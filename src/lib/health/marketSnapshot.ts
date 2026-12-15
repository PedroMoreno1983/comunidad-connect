import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { HEALTH_MARKET_INSURERS, toMarketPlan, type HealthMarketPlan } from './market';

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

export function marketSnapshot() {
    if (cached && Date.now() - cached.time < 600_000) return Promise.resolve(cached.result);
    return pending ??= readSnapshot().then(result => {
        cached = { result, time: Date.now() };
        return result;
    }).finally(() => { pending = undefined; });
}
