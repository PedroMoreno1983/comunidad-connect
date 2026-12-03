import { describe, expect, it } from 'vitest';
import { normalizeHealthPlanName } from '@/lib/health/catalogText';

describe('nombres publicados de planes', () => {
    it('repara los bytes UTF-8 leídos como Latin-1 del catálogo 202609', () => {
        expect(normalizeHealthPlanName('ESENCIAL SANTA MAR\u00c3\u008dA 50H40A-0626'))
            .toBe('ESENCIAL SANTA MARÍA 50H40A-0626');
    });
    it('preserva texto correcto y repara solo la parte mezclada', () => {
        expect(normalizeHealthPlanName('CLÍNICA ÑUÑOA')).toBe('CLÍNICA ÑUÑOA');
        expect(normalizeHealthPlanName('CLÍNICA PE\u00c3\u0091ALOLÉN')).toBe('CLÍNICA PEÑALOLÉN');
        expect(normalizeHealthPlanName('PLAN-A 2026')).toBe('PLAN-A 2026');
    });
    it('es idempotente y no adivina caracteres irrecuperables', () => {
        expect(normalizeHealthPlanName(normalizeHealthPlanName('SALUD MA\u00c3\u00adZ'))).toBe('SALUD MAíZ');
        expect(normalizeHealthPlanName('PLAN \u00c3\u0097\ufffd')).toBe('PLAN \u00c3\u0097\ufffd');
    });
});
