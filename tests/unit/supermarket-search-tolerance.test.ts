import { describe, expect, it } from 'vitest';
import { isProductSuitableForRequest } from '@/lib/supermarket/basket';
import {
    catalogProductSearchText,
    catalogSearchScore,
    matchAnchors,
    productMatchScore,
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
});
