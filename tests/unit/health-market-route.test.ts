import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { HEALTH_MARKET_INSURERS } from '@/lib/health/market';

const h = vi.hoisted(() => ({ profile: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: h.profile }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({ supabaseAdmin: { from: h.from } }));
vi.mock('@/lib/security/rateLimit', () => ({ enforceDistributedRateLimit: vi.fn(async () => null) }));
import { GET } from '@/app/api/health/market/route';

function data(count: number, partial = false) {
    const codes = HEALTH_MARKET_INSURERS.map(row => row.code).sort((a, b) => a - b);
    const rows = Array.from({ length: count }, (_, index) => ({
        isapre_code: codes[Math.min(6, Math.floor(index * 7 / count))], plan_code: `P-${index}`, name: `Plan ${index}`,
        care_mode: 'preferente', period: '202609', price_unit: 'UF', base_price: 10, regions: [13],
    }));
    const ranges: [number, number][] = [];
    const offered = vi.fn();
    const queries = vi.fn();
    h.from.mockImplementation(() => {
        const b = {
            select: (_columns: string, opts?: { head?: boolean }) => {
                if (opts?.head) return { eq: () => ({ eq: () => ({ in: async () => ({ count, error: null }) }) }) };
                return b;
            },
            eq: (field: string, value: unknown) => { if (field === 'period') queries(value); return b; },
            in: (_field: string, ids: number[]) => { offered(ids); return b; },
            order: () => b,
            limit: () => b,
            maybeSingle: async () => ({ data: { period: '202609' }, error: null }),
            range: async (start: number, last: number) => {
                ranges.push([start, last]);
                return { data: partial ? [] : rows.slice(start, last + 1), error: null };
            },
        };
        return b;
    });
    return { ranges, offered, queries };
}

const request = (search = '') => new NextRequest(`https://example.test/api/health/market${search}`);

describe('GET /api/health/market', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        h.profile.mockResolvedValue({ role: 'resident' });
    });

    it('retains resident authentication and rejects invalid filters before reading data', async () => {
        h.profile.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: 'admin' });
        expect((await GET(request())).status).toBe(401);
        expect((await GET(request())).status).toBe(403);
        expect((await GET(request('?insurer=76'))).status).toBe(400);
        expect(h.from).not.toHaveBeenCalled();
    });

    it('never serves a partial snapshot as the national market', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        data(501, true);
        const result = await GET(request());
        expect(result.status).toBe(503);
        log.mockRestore();
    });

    it('returns filtered pages from one complete cut without requiring a user profile form', async () => {
        const d = data(501);
        const result = await GET(request('?region=13&page=42'));
        expect(result.status).toBe(200);
        expect(result.headers.get('cache-control')).toBe('private, no-store');
        const body = await result.json();
        expect(body).toMatchObject({ period: '202609', total: 501, catalogTotal: 501, page: 42, pages: 42 });
        expect(body.plans).toHaveLength(9);
        expect(d.ranges).toEqual([[0,499], [500,999]]);
        expect(d.offered).toHaveBeenCalledWith(expect.arrayContaining([67,78,80,81,99,107,108]));
        expect(d.queries.mock.calls).toEqual([['202609'], ['202609']]);
    });
});
