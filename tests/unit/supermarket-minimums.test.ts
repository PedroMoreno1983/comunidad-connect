/**
 * Compra mínima por supermercado (01-12-2026): un tester no sabía que Jumbo
 * exige un mínimo. Solo se informa el monto con fuente oficial y fecha.
 */
import { describe, expect, it } from 'vitest';
import { STORE_MINIMUMS, minimumNotice } from '@/lib/supermarketMinimums';

describe('compra mínima', () => {
    it('Jumbo: dice cuánto falta para el mínimo de retiro y el rango de despacho', () => {
        const notice = minimumNotice('Jumbo', 12_000);
        expect(notice.missingClp).toBe(7_990);
        expect(notice.text).toContain('Te faltan $7.990');
        expect(notice.text).toContain('de $19.990 a $50.000 según tu comuna');
        expect(notice.source).toContain('jumbo.cl');
    });

    it('Jumbo: sobre el mínimo, lo confirma sin decir que falta', () => {
        const notice = minimumNotice('Jumbo', 25_000);
        expect(notice.missingClp).toBe(0);
        expect(notice.text).toContain('Cumples la compra mínima de Jumbo');
    });

    it('sin dato oficial no inventa un monto: pide revisarlo en la tienda', () => {
        const notice = minimumNotice('Lider', 5_000);
        expect(notice.missingClp).toBe(0);
        expect(notice.text).toBe('Revisa en Lider la compra mínima y el costo de despacho para tu comuna antes de pagar.');
        expect(notice.source).toBeUndefined();
    });

    it('cada mínimo informado trae fuente y fecha', () => {
        for (const rule of Object.values(STORE_MINIMUMS)) {
            expect(rule.source.startsWith('https://')).toBe(true);
            expect(rule.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
    });
});
