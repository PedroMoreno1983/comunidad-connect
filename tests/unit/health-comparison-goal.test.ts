import { describe, expect, it } from 'vitest';
import type { HealthPlan, HealthPlanQuote } from '@/lib/types/health';
import { filterHealthComparisonGoal } from '@/lib/health/comparisonGoal';

function quote(code: string, monthlyClp: number, changes: Partial<HealthPlan> = {}): HealthPlanQuote {
    return {
        plan: { code, isapreCode: 107, careMode: 'preferente', period: '202609', ambulatoryPct: 70, hospitalPct: 80, ...changes } as HealthPlan,
        monthlyClp, reasons: [], warnings: [], monthlyUf: 0, gesUf: 0, coverageScore: null, outsideNetworkPct: null, outOfPocketClp: 0,
    };
}
const current = quote('ACTUAL', 140000);

describe('health comparison by goal', () => {
    it('filters strictly below the current amount and excludes the same plan', () => {
        const r = filterHealthComparisonGoal([current, quote('B',133000), quote('A',120000), quote('EQUAL',140000), quote('OVER',150000)], current, null, 105000, { goal: 'save' });
        expect(r?.goalResult).toMatchObject({ status: 'matched', total: 2 });
        expect(r?.alternatives.map(x => x.plan.code)).toEqual(['A','B']);
    });

    it('does not treat the 7% as the current price without a Fonasa baseline', () => {
        const data = [quote('A',120000)];
        expect(filterHealthComparisonGoal(data, null, null, 105000, { goal: 'save' })?.goalResult.status).toBe('no_price_baseline');
        expect(filterHealthComparisonGoal(data, null, null, 105000, { goal: 'save', baselineSystem: 'fonasa' })?.goalResult.status).toBe('empty');
        expect(filterHealthComparisonGoal(data, null, 140000, 105000, { goal: 'save' })?.goalResult.status).toBe('matched');
    });

    it('admits only an exact fiche for the selected clinic, plan code, insurer, mode and period', () => {
        const code = '13-SF267-26';
        const r = filterHealthComparisonGoal([quote(code,150000), quote(code,120000,{isapreCode:99}), quote(code,100000,{period:'202610'}),
            quote(code,110000,{careMode:'cerrado'}), quote('13-SF267-27',90000)], current, null, 105000, { goal:'clinic', clinicId:'davila-vespucio' });
        expect(r?.goalResult).toMatchObject({ status: 'matched', total: 1, clinicId:'davila-vespucio' });
        expect(r?.alternatives.map(x => x.monthlyClp)).toEqual([150000]);
    });

    it('explicitly labels a documented hospital-only match', () => {
        const r = filterHealthComparisonGoal([quote('13-SF267-26',150000)], current, null, 105000, { goal:'clinic', clinicId:'hospital-clinico-uc' });
        expect(r?.alternatives[0]?.reasons[0]).toMatch(/solo una cobertura verificada/);
    });

    it('only compares jointly non-worse published percentages for same mode and period', () => {
        const r = filterHealthComparisonGoal([quote('GOOD',145000,{hospitalPct:90}), quote('LOSE',120000,{hospitalPct:90,ambulatoryPct:60}),
            quote('MISSING',130000,{hospitalPct:90,ambulatoryPct:null}), quote('NEW',145000,{hospitalPct:90,period:'202610'}),
            quote('MODE',145000,{hospitalPct:90,careMode:'cerrado'}), current], current, null, 105000, { goal:'coverage' });
        expect(r?.goalResult).toMatchObject({ status: 'matched', total: 1 });
        expect(r?.alternatives.map(x => x.plan.code)).toEqual(['GOOD']);
        expect(filterHealthComparisonGoal([quote('A',120000)], null, null, 105000, { goal:'coverage' })?.goalResult.status).toBe('no_coverage_baseline');
    });

    it('retains existing general mode and shows three matches without hiding the total', () => {
        const quotes = [1,2,3,4].map(n => quote(String(n), 100000 + n));
        expect(filterHealthComparisonGoal(quotes, current, null, 105000, { goal:'balanced' })).toBeUndefined();
        const r = filterHealthComparisonGoal(quotes, current, null, 105000, { goal:'save' });
        expect(r?.goalResult.total).toBe(4);
        expect(r?.alternatives).toHaveLength(3);
    });
});
