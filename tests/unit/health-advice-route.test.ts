import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const testState = vi.hoisted(() => ({ role: 'resident' as string | null, list: [] as Record<string, unknown>[], lookup: null as Record<string, unknown> | null }));
vi.mock('@/lib/security/rateLimit', () => ({ enforceDistributedRateLimit: async () => null }));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: async () => testState.role ? { role: testState.role } : null }));
vi.mock('@/lib/coco/normaResearch', () => ({ isNormaConfigured: () => false, researchChileanLaw: vi.fn() }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    supabaseAdmin: {
        from: (name: string) => ({
            select: () => {
                const query = {
                    eq: () => query, in: () => query, contains: () => query, order: () => query, limit: () => query,
                    range: async () => ({ data: testState.list, error: null }),
                    maybeSingle: async () => ({ data: name === 'health_data_loads' ? { period: '202609' } : testState.lookup, error: null }),
                };
                return query;
            },
        }),
    },
}));

import { POST } from '@/app/api/health/advice/route';
import { verdictFor } from '@/lib/health/advisor';
import type { HealthPlan, HealthPlanQuote } from '@/lib/types';

const input = { beneficiaries: [{ age: 42, role: 'cotizante' }], taxableIncome: 1_100_000, region: 13 };
function request(body: Record<string, unknown>) {
    return new NextRequest('https://conviveconnect.com/api/health/advice', { method: 'POST', body: JSON.stringify(body) });
}

describe('Health comparison route', () => {
    beforeEach(() => {
        testState.role = 'resident';
        testState.list = [];
        testState.lookup = null;
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('requires an exact documented clinic selection when the clinic goal is chosen', async () => {
        expect((await POST(request({ ...input, goal:'clinic', clinicId:'other' }))).status).toBe(400);
        const response = await POST(request({ ...input, goal:'clinic', clinicId:'bupa-santiago' }));
        expect(response.status).toBe(200);
        expect((await response.json()).goalResult).toEqual({ goal:'clinic', status:'empty', total:0, clinicId:'bupa-santiago' });
    });

    it('requires resident authentication', async () => {
        testState.role = null;
        expect((await POST(request(input))).status).toBe(401);
        testState.role = 'admin';
        expect((await POST(request(input))).status).toBe(403);
    });

    it('reports a missing plan without discarding a manual amount; never caches the response', async () => {
        const response = await POST(request({ ...input, currentPlan: { isapreCode: 67, code: 'QA-UNKNOWN' }, currentMonthlyUf: 4.5 }));
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const data = await response.json();
        expect(data.current).toBeNull();
        expect(data.currentPlanNotFound).toBe(true);
        expect(data.currentReportedMonthlyClp).toBe(Math.round(data.ufValue * 4.5));
        expect(data.dataPeriod).toBe('202609');
        expect(data.verdict).toContain('no podemos comparar su cobertura');
        expect(data.notices).toEqual([]);
    });

    it('keeps the selected coverage and uses the price paid instead of its catalog estimate', async () => {
        testState.lookup = { isapre_code: 67, plan_code: 'QA-CODE', name: 'Plan ficticio', period: '202609',
            selling: false, care_mode: 'libre_eleccion', regions: [13], price_unit: 'UF', base_price: 15,
            ambulatory_pct: 70, hospital_pct: 80 };
        const response = await POST(request({ ...input, currentPlan: { isapreCode: 67, code: 'QA-CODE' }, currentMonthlyUf: 4.5 }));
        expect(response.status).toBe(200);
        const data = await response.json();
        expect(data.current.plan.hospitalPct).toBe(80);
        expect(data.current.monthlyUf).toBe(4.5);
        expect(data.currentPlanNotFound).toBe(false);
        expect(data.verdict).toContain('El precio que ingresaste');
    });

    it('uses the exact amount in CLP even if the identified plan catalog price differs', async () => {
        testState.lookup = { isapre_code: 67, plan_code: 'QA-CLP', name: 'Plan ficticio', period: '202609',
            selling: false, care_mode: 'preferente', regions: [13], price_unit: 'UF', base_price: 15 };
        const response = await POST(request({ ...input, currentPlan: { isapreCode: 67, code: 'QA-CLP' }, currentMonthlyClp: 134500 }));
        expect(response.status).toBe(200);
        const data = await response.json();
        expect(data.current.monthlyClp).toBe(134500);
        expect(data.currentReportedMonthlyClp).toBe(134500);
        expect(data.current.plan.code).toBe('QA-CLP');
    });

    it('does not guess which price to use when both currencies are set', async () => {
        const response = await POST(request({ ...input, currentMonthlyClp: 134500, currentMonthlyUf: 4.5 }));
        expect(response.status).toBe(400);
    });

    it('validates an invalid manual amount rather than silently ignoring it', async () => {
        const response = await POST(request({ ...input, currentMonthlyUf: 'abc' }));
        expect(response.status).toBe(400);
        expect((await response.json()).error).toMatch(/precio actual/i);
    });
});

describe('Health comparison verdict', () => {
    it('does not describe a lower priced closed plan as comparable to libre elección', () => {
        const plan = { isapreCode: 67, isapreName: 'Prueba', name: 'Prueba', careMode: 'libre_eleccion', coverage: null, ambulatoryPct: 80, hospitalPct: 90 } as HealthPlan;
        const current = { plan, monthlyClp: 150_000, coverageScore: 80 } as HealthPlanQuote;
        const candidate = { ...current, plan: { ...plan, careMode: 'cerrado' as const }, monthlyClp: 100_000 };
        const verdict = verdictFor(current, null, [candidate], 70_000, undefined);
        expect(verdict).not.toContain('menor al mes');
        expect(verdict).toContain('no garantiza menor gasto ni la misma cobertura');
    });
});
