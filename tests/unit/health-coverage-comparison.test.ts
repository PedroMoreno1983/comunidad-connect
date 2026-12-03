import { describe, expect, it } from 'vitest';
import { comparePublishedCoverage, coverageComparisonBlockCopy, hasSamePublishedCoverageBasis, publishedPercentage } from '@/lib/health/coverageComparison';
import { hasComparableCoverage, quotePlan } from '@/lib/health/pricing';
import type { HealthAdvisorInput, HealthPlan } from '@/lib/types/health';

const plan: HealthPlan = {
    isapreCode: 80, isapreName: 'Vida Tres', code: 'P1', name: 'Primer plan', selling: true, careMode: 'preferente',
    regions: [13], priceUnit: 'UF', basePrice: 2, ambulatoryPct: 70, hospitalPct: 80, annualCapUf: 1_000,
    restrictsBirth: false, restrictedServices: [], coverage: null, lastAdjustment: null, members: 1, period: '202609',
};

describe('published health coverage changes', () => {
    it('shows signed percentage-point deltas on the same modality and period', () => {
        expect(comparePublishedCoverage(plan, { ...plan, ambulatoryPct: 80.25, hospitalPct: 65 })).toEqual({
            status: 'same_basis',
            ambulatory: { current: 70, candidate: 80.25, points: 10.25 },
            hospital: { current: 80, candidate: 65, points: -15 },
        });
    });

    it('preserves explicit zero and does not substitute missing percentages', () => {
        expect(comparePublishedCoverage({ ...plan, ambulatoryPct: null, hospitalPct: 0 }, { ...plan, hospitalPct: 0 })).toEqual({
            status: 'same_basis',
            ambulatory: null,
            hospital: { current: 0, candidate: 0, points: 0 },
        });
    });

    it('allows one metric with adequate data, even if the other is invalid', () => {
        expect(comparePublishedCoverage(plan, { ...plan, ambulatoryPct: -5, hospitalPct: 0 })).toEqual({
            status: 'same_basis', ambulatory: null, hospital: { current: 80, candidate: 0, points: -80 },
        });
    });

    it.each([NaN, Infinity, -1, 100.01, null, undefined])('rejects invalid percentages: %s', value => {
        expect(publishedPercentage(value)).toBeNull();
    });

    it('withholds deltas for different modalities and tells the resident why', () => {
        const result = comparePublishedCoverage(plan, { ...plan, careMode: 'cerrado' });
        expect(result).toEqual({ status: 'different_mode' });
        expect(coverageComparisonBlockCopy('different_mode')).toMatch(/redes distintas/);
    });

    it('withholds deltas for different or missing catalog periods and for unidentified plans', () => {
        expect(comparePublishedCoverage(plan, { ...plan, period: '202608' })).toEqual({ status: 'different_period' });
        expect(hasSamePublishedCoverageBasis({ ...plan, period: '' }, { ...plan, period: '' })).toBe(false);
        expect(hasSamePublishedCoverageBasis({ ...plan, period: '202613' }, { ...plan, period: '202613' })).toBe(false);
        expect(comparePublishedCoverage(null, plan)).toEqual({ status: 'unidentified' });
    });

    it('does not let an incompatible period through the server candidate filter', () => {
        const input: HealthAdvisorInput = { beneficiaries: [{ age: 41, role: 'cotizante' }], taxableIncome: 1_000_000, region: 13 };
        const current = quotePlan(plan, input, 40_000, 70_000);
        expect(hasComparableCoverage(quotePlan({ ...plan, code: 'P2', period: '202608' }, input, 40_000, 70_000), current)).toBe(false);
    });
});
