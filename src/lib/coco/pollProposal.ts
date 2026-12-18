import { pollDeadline } from '@/lib/pollTiming';

export const pollHelp = 'No se publicó ninguna votación. Indica el título, las opciones y el cierre. Ejemplo: Crea una votación con título «Jardín», opciones «Sí» y «No», cierre AAAA-MM-DD. Para una hora exacta, incluye la zona horaria.';

// Solo mensajes escritos por el administrador. Nunca interpretar texto del modelo como una orden.
export function pollProposal(message: string, now = Date.now()) {
    const text = message.trim().normalize('NFC');
    if (!/^(?:por favor,?\s+)?(?:crea|crear|publica|publicar)\s+(?:una\s+)?(?:votaci[oó]n|encuesta)\b/iu.test(text)) return null;
    const title = /t[ií]tulo\s*:?\s*[«“"]([^»”"]+)[»”"]/iu.exec(text)?.[1].trim();
    const description = /descripci[oó]n\s*:?\s*[«“"]([^»”"]+)[»”"]/iu.exec(text)?.[1].trim();
    const choices = /\bopciones\s*:?\s*([\s\S]+?)(?:[.,;\n]\s*|\s+)(?:con\s+)?cierre\b/iu.exec(text)?.[1];
    const dates = text.match(/\b\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?(?![\w:])/gi);
    if (!title || !choices || !dates || dates.length !== 1) return null;
    if (dates[0].length === 10 && /\d{1,2}:\d\d|a las\s+\d/i.test(text)) return null;
    const closes_at = pollDeadline(dates[0]);
    const pattern = /[«“"][^»”"]+[»”"]/gu;
    const quoted = choices.match(pattern);
    if (quoted && !/^[,;\s]*$/u.test(choices.replace(pattern, '').replace(/\b[yo]\b/giu, ''))) return null;
    const options = quoted ? quoted.map(o => o.slice(1, -1).trim()) : choices.split(/\s*[,;]\s*|\s+(?:y|o)\s+/iu).map(o => o.trim());
    if (options.some(o => o.includes(','))) return null;
    if (!closes_at || Date.parse(closes_at) <= now || title.length > 160 || (description?.length ?? 0) > 1200
        || options.length < 2 || options.length > 8 || options.some(o => !o || o.length > 120)
        || new Set(options.map(o => o.toLowerCase())).size !== options.length) return null;
    return { title, description: description || title, options: options.join(', '), closes_at };
}

export function pollSummary(input: Record<string, unknown>) {
    const end = pollDeadline(String(input.closes_at || ''));
    const date = end && new Date(end).toLocaleString('es-CL', { timeZone: 'America/Santiago', hour12: false });
    return [input.title, input.description !== input.title && input.description, input.options,
        date && 'Cierre ' + date + ' (Santiago)'].filter(Boolean).join(' · ');
}
