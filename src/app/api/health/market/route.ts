import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import {
    buildHealthMarketResponse, HEALTH_MARKET_INSURERS, parseHealthMarketFilters, toMarketPlan,
    type HealthMarketPlan,
} from '@/lib/health/market';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
const openCodes = HEALTH_MARKET_INSURERS.map(item => item.code);
const COLUMNS = 'isapre_code, plan_code, name, period, care_mode, regions, price_unit, base_price';
const BATCH = 500;
type Snapshot = { plans: HealthMarketPlan[]; period: string | null };
let cached: { result: Snapshot; time: number } | undefined;
let pending: Promise<Snapshot> | undefined;

async function readSnapshot(): Promise<Snapshot> {
    const offered = () => supabaseAdmin.from('health_plans').select(COLUMNS)
        .eq('selling', true).in('isapre_code', openCodes);
    const latest = await offered().order('period', { ascending: false }).limit(1).maybeSingle();
    if (latest.error) throw latest.error;
    const period = latest.data?.period;
    if (!period) return { plans: [], period: null };
    if (!/^\d{4}(0[1-9]|1[0-2])$/.test(period)) throw new Error('invalid_catalog_period');

    const { count, error } = await supabaseAdmin.from('health_plans').select('plan_code', { count: 'exact', head: true })
        .eq('selling', true).eq('period', period).in('isapre_code', openCodes);
    if (error) throw error;
    if (count === null || count === 0 || count > 10000) throw new Error('invalid_market_size');

    const offsets = Array.from({ length: Math.ceil(count / BATCH) }, (_, index) => index * BATCH);
    const batches = [];
    for (let index = 0; index < offsets.length; index += 5) {
        batches.push(...await Promise.all(offsets.slice(index, index + 5).map(offset =>
            offered().eq('period', period).order('isapre_code').order('plan_code').range(offset, offset + BATCH - 1))));
    }
    if (batches.some(result => result.error)) throw new Error('incomplete_market_snapshot');
    const plans = batches.flatMap(result => (result.data ?? []).map(toMarketPlan));
    const distinct = new Set(plans.map(plan => JSON.stringify([plan.isapreCode, plan.code])));
    if (plans.length !== count || distinct.size !== count) throw new Error('changed_market_snapshot');
    return { plans, period };
}

function snapshot() {
    if (cached && Date.now() - cached.time < 600_000) return Promise.resolve(cached.result);
    return pending ??= readSnapshot().then(result => {
        cached = { result, time: Date.now() };
        return result;
    }).finally(() => { pending = undefined; });
}

export async function GET(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'health.market', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return NextResponse.json({ error: 'Inicia sesión.' }, { status: 401, headers });
    if (profile.role !== 'resident') return NextResponse.json({ error: 'Esta opción está disponible para residentes.' }, { status: 403, headers });
    const filters = parseHealthMarketFilters(request.nextUrl.searchParams);
    if (!filters) return NextResponse.json({ error: 'Revisa los filtros del catálogo.' }, { status: 400, headers });
    try {
        const catalog = await snapshot();
        return NextResponse.json(buildHealthMarketResponse(catalog.plans, catalog.period, filters), { headers });
    } catch {
        console.error('[health-market] unable to load complete market snapshot');
        return NextResponse.json({ error: 'No pudimos cargar el catálogo completo. Vuelve a intentarlo.' }, { status: 503, headers });
    }
}
