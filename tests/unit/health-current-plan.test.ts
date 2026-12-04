import { describe, expect, it } from 'vitest';
import { healthMonthlyPriceDelta, parseHealthCurrentPrice, parseHealthReportedPercentage } from '@/lib/health/currentPlan';

describe('precio del plan actual', () => {
    it('entiende pesos y UF sin convertir la unidad equivocada', () => {
        expect(parseHealthCurrentPrice(' 134.500 ', 'CLP')).toBe(134500);
        expect(parseHealthCurrentPrice('134500', 'CLP')).toBe(134500);
        expect(parseHealthCurrentPrice('4,85', 'UF')).toBe(4.85);
        expect(parseHealthCurrentPrice('4.85', 'UF')).toBe(4.85);
        expect(parseHealthCurrentPrice('134.500', 'UF')).toBe(134.5);
    });

    it.each(['', '0', '134.50', '1,25', '$120000', '-500', '30000001', '1e6'])('rechaza pesos ambiguos: %s', value => {
        expect(parseHealthCurrentPrice(value, 'CLP')).toBeNull();
    });

    it('no inventa una diferencia si falta el dato actual', () => {
        expect(healthMonthlyPriceDelta(null, 120000)).toBeNull();
        expect(healthMonthlyPriceDelta(90000, NaN)).toBeNull();
        expect(healthMonthlyPriceDelta(134500, 120000)).toBe(-14500);
        expect(healthMonthlyPriceDelta(100000, 113200)).toBe(13200);
        expect(healthMonthlyPriceDelta(0, 0)).toBe(0);
    });
});

describe('porcentajes que el usuario lee de su cartola', () => {
    it.each([['0', 0], ['100', 100], [' 70,5 ', 70.5], ['60.25', 60.25]])('interpreta %s como %s', (raw, value) => {
        expect(parseHealthReportedPercentage(raw)).toBe(value);
    });
    it.each(['', '101', '100,01', '-5', '10%', '3e1', '1,2,3', '55.555', 'Infinity'])('no toma %s como un porcentaje informado', raw => {
        expect(parseHealthReportedPercentage(raw)).toBeNull();
    });
});
