import { describe, expect, it } from 'vitest';
import { isProductSuitableForRequest } from '@/lib/supermarket/basket';
import { readFileSync } from 'node:fs';
import { parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import {
    canonicalCatalogTerm,
    catalogProductSearchText,
    catalogSearchScore,
    matchAnchors,
    productMatchScore,
    typoFallbackAnchors,
} from '@/lib/supermarket/text';

/*
 * 12-12-2026: Diego escribió "tallarines talliani" en la lista y ni Jumbo ni
 * Líder lo encontraron; con el nombre copiado de jumbo.cl cargó al tiro.
 * Nombres reales leídos en jumbo.cl y lider.cl el 14-12-2026.
 */
const JUMBO_TALLARIN = 'Tallarín N°77 Talliani 400 g';
const JUMBO_SPAGHETTI = 'Spaghetti N°5 Talliani Al Huevo 400 g';
const LIDER_TALLARINES = 'Fideo Pasta Tallarines N°77 Bolsa 400 g';
const LIDER_SPAGHETTI = 'Fideo Pasta al Huevo Spaghetti N°5 Bolsa 400 g';

describe('búsqueda tolerante del súper', () => {
    it('el plural en -es calza con el singular de la ficha', () => {
        expect(productMatchScore('tallarines talliani', JUMBO_TALLARIN)).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('tallarines', JUMBO_TALLARIN)).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('panes', 'Pan Amasado 6 un')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('nueces', 'Nuez Mariposa 200 g')).toBeGreaterThanOrEqual(70);
        expect(matchAnchors('tallarines talliani')).toEqual(['tallarin', 'talliani']);
    });

    it('no corta plurales con consonante doble ni rompe los ya cubiertos', () => {
        expect(productMatchScore('sobres', 'Sobre Té Verde')).toBeGreaterThanOrEqual(0);
        expect(productMatchScore('postres', 'Postre de Leche Vainilla')).toBeGreaterThanOrEqual(0);
        expect(productMatchScore('limones', 'Limón Granel')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('cereales', 'Cereal Chocapic 400 g')).toBeGreaterThanOrEqual(70);
    });

    it('mayúsculas, tildes y orden de palabras no importan', () => {
        expect(productMatchScore('TALLARÍN TALLIANI', JUMBO_TALLARIN)).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('talliani tallarines', JUMBO_TALLARIN)).toBeGreaterThanOrEqual(0);
    });

    it('tolera una letra de error en palabras largas, debajo de la grafía exacta', () => {
        const typo = productMatchScore('tallarines taliani', JUMBO_TALLARIN);
        const exact = productMatchScore('tallarines talliani', JUMBO_TALLARIN);
        expect(typo).toBeGreaterThanOrEqual(70);
        expect(typo).toBeLessThan(exact);
        expect(productMatchScore('talarines', JUMBO_TALLARIN)).toBeGreaterThanOrEqual(0);
        expect(productMatchScore('tallrain talliani', JUMBO_TALLARIN)).toBeGreaterThanOrEqual(0);
        expect(productMatchScore('tlalrian talliani', JUMBO_TALLARIN)).toBe(-1);
    });

    it('no confunde palabras cortas ni pares reales a una letra', () => {
        expect(productMatchScore('palta', 'Pasta Dental Colgate 90 g')).toBe(-1);
        expect(productMatchScore('pimiento', 'Pimienta Negra Molida 20 g')).toBe(-1);
        expect(productMatchScore('pimienta', 'Pimiento Rojo Unidad')).toBe(-1);
    });

    it('la grafía de la pasta varía entre cadenas', () => {
        expect(productMatchScore('espagueti talliani', JUMBO_SPAGHETTI)).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('spaguetti', 'Spaghetti N°5 Carozzi 400 g')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('fettuccine', 'Fideo Pasta al Huevo Fetuccini N°88 Bolsa 400 g')).toBeGreaterThanOrEqual(0);
    });

    it('Líder antepone "Fideo Pasta" y no escribe la marca en el nombre', () => {
        expect(productMatchScore('tallarines', LIDER_TALLARINES)).toBeGreaterThanOrEqual(0);
        expect(productMatchScore('spaghetti', LIDER_SPAGHETTI)).toBeGreaterThanOrEqual(0);
        expect(productMatchScore('spaghetti talliani', LIDER_SPAGHETTI)).toBe(-1);
        expect(productMatchScore('spaghetti talliani', LIDER_SPAGHETTI, 'Talliani')).toBeGreaterThanOrEqual(0);
        expect(catalogSearchScore('spaghetti talliani', catalogProductSearchText(LIDER_SPAGHETTI, 'Talliani'))).toBeGreaterThanOrEqual(0);
        expect(isProductSuitableForRequest(LIDER_SPAGHETTI, 'spaghetti talliani', undefined, { brand: 'Talliani' })).toBe(true);
        expect(productMatchScore('leche colun', 'Leche Entera 1 L', 'Colun')).toBeGreaterThanOrEqual(0);
    });

    it('la familia delante no abre la puerta a otros productos', () => {
        expect(productMatchScore('tallarines', 'Salsa para Tallarines Pomarola')).toBe(-1);
        expect(productMatchScore('pasta', 'Fideo Pasta Tallarines N°77')).toBeGreaterThanOrEqual(0);
    });

    it('"ll" e "y", "v" y "b", "z" y "s" suenan igual', () => {
        expect(productMatchScore('mantequiya', 'Mantequilla Colun con Sal 250 g')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('lavalosa', 'Lavalozas Quix Limón 750 ml')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('poyo', 'Pollo Entero Congelado kg')).toBeGreaterThanOrEqual(0);
    });

    it('la marca a secas encuentra el producto aunque esté al medio o solo en el campo marca', () => {
        expect(productMatchScore('nescafé', 'Café Instantáneo Nescafé Tradición 170 g', 'Nescafé')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('nescafe', 'Café Instantáneo Tradición 170 g', 'Nescafé')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('nescafe', 'Café Instantáneo Tradición 170 g', 'Cafetto')).toBe(-1);
    });

    it('nombres coloquiales: pasta de dientes, vienesas, vino tinto', () => {
        expect(canonicalCatalogTerm('pasta de dientes')).toBe('pasta dental');
        expect(productMatchScore('pasta de dientes', 'Pasta Dental Colgate Triple Acción 90 g')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('vienesas', 'Salchicha Vienesa San Jorge 20 un')).toBeGreaterThanOrEqual(0);
        expect(productMatchScore('vino tinto', 'Vino Cabernet Sauvignon Gato 1,5 L')).toBeGreaterThanOrEqual(70);
        expect(productMatchScore('vino blanco', 'Vino Cabernet Sauvignon Gato 1,5 L')).toBe(-1);
        expect(productMatchScore('vino blanco', 'Vino Sauvignon Blanc Santa Rita 750 ml')).toBeGreaterThanOrEqual(70);
    });

    it('el error de tipeo tiene anclas de segunda vuelta para llegar a la base', () => {
        expect(typoFallbackAnchors('mantequiya')).toEqual(expect.arrayContaining(['mant', 'mantequilla']));
        expect(typoFallbackAnchors('detergnte')).toContain('dete');
        expect(typoFallbackAnchors('sal')).toEqual([]);
    });

    it('cada término del corpus de auditoría se lee como un producto con ancla', () => {
        const corpus = JSON.parse(readFileSync('tests/fixtures/supermarket-term-corpus.json', 'utf8')) as {
            terms: Array<{ term: string }>;
        };
        for (const { term } of corpus.terms) {
            const [item] = parseGroupShoppingList(term, true);
            expect(item, term).toBeDefined();
            expect(matchAnchors(canonicalCatalogTerm(item.term)).length, term).toBeGreaterThan(0);
        }
    });

    it('auditoría 14-12-2026: la marca a secas y "Pasta Tallarin" con la marca solo en su campo', () => {
        // Fichas reales del catálogo, con su campo marca.
        expect(catalogSearchScore('nescafé', 'Café Instantáneo Nescafé Tradición Tarro 170 g', 'Nescafé')).toBeGreaterThanOrEqual(70);
        expect(catalogSearchScore('milo', 'Saborizante en Polvo Milo Chocolate Pote 380 g', 'MILO')).toBeGreaterThanOrEqual(70);
        expect(catalogSearchScore('milo', 'Leche Sabor Chocolate', 'Milo')).toBeGreaterThanOrEqual(70);
        expect(isProductSuitableForRequest('Leche Sabor Chocolate', 'milo', undefined, { brand: 'Milo' })).toBe(true);
        expect(isProductSuitableForRequest('Saborizante en Polvo Milo Chocolate Pote 380 g', 'milo', undefined, { brand: 'MILO' })).toBe(true);
        expect(isProductSuitableForRequest('Leche en Polvo Entera 800 g', 'leche', undefined, { brand: 'Colun' })).toBe(false);
        expect(catalogSearchScore('tallarines taliani', 'Pasta Tallarin N°78 Huevo', 'TALLIANI')).toBeGreaterThanOrEqual(70);
    });
});
