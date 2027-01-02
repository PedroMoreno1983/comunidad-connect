/**
 * Búsqueda en los documentos de la comunidad por tema, no solo por palabras.
 *
 * Un reglamento dice "animales domésticos" y el vecino pregunta por su perro.
 * CoCo manda la pregunta y además los términos con que el documento podría
 * decirlo (related_terms). Aquí se buscan todos, se ordenan las páginas por
 * relevancia (BM25) y el extracto se toma de la parte que más términos reúne.
 * No usa otro proveedor: los documentos no salen de la base por esta búsqueda.
 */

export interface SearchablePage {
    documentId: string;
    page: number;
    text: string;
}

export interface SearchTerm {
    /** Raíces de las palabras, en orden. Más de una: la frase completa. */
    stems: string[];
    weight: number;
}

/** Lo que la persona preguntó pesa más que los sinónimos. */
const RELATED_WEIGHT = 0.6;
const PHRASE_BONUS = 1.5;
const MAX_RELATED_TERMS = 12;

const STOP_WORDS = new Set(('a al algo ante aqui articulo asi aun cada como con cual cuando cuanto de del desde dice dicen donde dos el ella en entre era es esa ese eso esta este esto estos hacer hay hasta la las le les lo los mas me mi mis muy ni no nos o or para pero por porque puede pueden puedo que quien reglamento se segun ser si sin sobre son su sus tambien te tener tengo tiene todo tu un una uno y ya yo').split(' '));

export function foldText(value: string) {
    // Carácter por carácter: los índices sirven también para cortar el texto original.
    return Array.from(value.toLocaleLowerCase('es-CL'), char => {
        if (char === 'ñ') return char;
        const plain = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return plain.length === char.length ? plain : char;
    }).join('');
}

/** Raíz aproximada: junta singular y plural, y masculino y femenino. */
export function stem(word: string) {
    if (word.length <= 3 || /\d/.test(word)) return word;
    if (/[^aeiou]es$/.test(word) && word.length > 4) return word.slice(0, -2).replace(/c$/, 'z');
    return word.replace(/s$/, '').replace(/[aeo]$/, '');
}

interface Token { stem: string; at: number }

function tokenize(text: string): Token[] {
    return Array.from(foldText(text).matchAll(/[a-z0-9ñ]+/g), match => ({ stem: stem(match[0]), at: match.index }));
}

const isMeaningful = (word: string) => !STOP_WORDS.has(word) && (word.length > 2 || /\d/.test(word));

function meaningfulWords(value: string) {
    return (foldText(value).match(/[a-z0-9ñ]+/g) ?? []).filter(isMeaningful);
}

/**
 * Las palabras como las espera Postgres: con sus tildes, porque su diccionario
 * reduce "administración" a "administr" pero deja "administracion" igual.
 */
function databaseWords(value: string) {
    return (value.toLocaleLowerCase('es-CL').normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [])
        .filter(word => isMeaningful(foldText(word)))
        .map(word => word.replace(/([cs])ion$/, '$1ión'));
}

/** Los términos a buscar: cada palabra de la pregunta, y cada término relacionado. */
export function searchTerms(query: string, related: string[] = []): SearchTerm[] {
    const terms = new Map<string, SearchTerm>();
    const add = (words: string[], weight: number) => {
        const stems = words.map(stem);
        const key = stems.join(' ');
        if (key && !terms.has(key)) terms.set(key, { stems, weight });
    };
    for (const word of meaningfulWords(query)) add([word], 1);
    for (const item of related.slice(0, MAX_RELATED_TERMS)) {
        const words = meaningfulWords(item);
        add(words, words.length > 1 ? RELATED_WEIGHT * PHRASE_BONUS : RELATED_WEIGHT);
    }
    return [...terms.values()];
}

/** Consulta para websearch_to_tsquery: cualquiera de los términos sirve. */
export function anyTermQuery(query: string, related: string[] = []) {
    // Una frase va sin comillas: "animales de compañía" también calza con "animales y mascotas de compañía".
    const words = databaseWords(query);
    const phrases = related.slice(0, MAX_RELATED_TERMS).map(item => databaseWords(item).join(' ')).filter(Boolean);
    return [...new Set([...words, ...phrases])].join(' or ');
}

/** Dónde aparece un término: las palabras de una frase deben estar juntas (hasta 5 palabras). */
function occurrences(tokens: Token[], term: SearchTerm) {
    const found: number[] = [];
    tokens.forEach((token, index) => {
        if (token.stem !== term.stems[0]) return;
        const near = tokens.slice(index, index + term.stems.length + 4).map(item => item.stem);
        if (term.stems.every(part => near.includes(part))) found.push(token.at);
    });
    return found;
}

export interface RankedPage extends SearchablePage {
    score: number;
    excerpt: string;
}

/** La ventana del texto que reúne más términos distintos. */
function bestExcerpt(text: string, hits: Array<{ at: number; term: number; value: number }>, size: number) {
    const sorted = [...hits].sort((a, b) => a.at - b.at);
    let start = sorted[0]?.at ?? 0;
    let best = -1;
    for (const first of sorted) {
        const seen = new Map<number, number>();
        for (const hit of sorted) if (hit.at >= first.at && hit.at < first.at + size * 0.7) seen.set(hit.term, hit.value);
        const total = [...seen.values()].reduce((sum, value) => sum + value, 0);
        if (total > best) { best = total; start = first.at; }
    }
    let from = Math.max(0, start - Math.floor(size / 5));
    // Partir en una palabra completa.
    if (from > 0) from = text.indexOf(' ', from) + 1 || from;
    const to = Math.min(text.length, from + size);
    return `${from > 0 ? '…' : ''}${text.slice(from, to).trim()}${to < text.length ? '…' : ''}`;
}

/**
 * Ordena las páginas por relevancia (BM25): pesa más un término raro que uno que
 * está en todas, y una página corta que una larga con las mismas menciones.
 */
export function rankPages(pages: SearchablePage[], query: string, related: string[] = [], options: { limit?: number; excerptSize?: number } = {}): RankedPage[] {
    const terms = searchTerms(query, related);
    if (!terms.length || !pages.length) return [];
    const read = pages.map(page => {
        const tokens = tokenize(page.text);
        return { page, length: tokens.length, found: terms.map(term => occurrences(tokens, term)) };
    });
    const average = read.reduce((sum, item) => sum + item.length, 0) / read.length || 1;
    const rarity = terms.map((term, index) => {
        const containing = read.filter(item => item.found[index].length).length;
        return term.weight * Math.log(1 + (read.length - containing + 0.5) / (containing + 0.5));
    });
    return read.map(({ page, length, found }) => {
        const values = found.map((at, index) => {
            const times = at.length;
            return rarity[index] * (times * 2.2) / (times + 1.2 * (0.25 + 0.75 * length / average));
        });
        return { page, found, score: values.reduce((sum, value) => sum + value, 0) };
    })
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || a.page.page - b.page.page)
        .slice(0, options.limit ?? 6)
        .map(({ page, found, score }) => ({
            ...page, score,
            excerpt: bestExcerpt(page.text, found.flatMap((at, term) => at.map(position => ({ at: position, term, value: rarity[term] }))), options.excerptSize ?? 900),
        }));
}
