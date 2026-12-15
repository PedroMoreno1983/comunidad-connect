import { HEALTH_CLINIC_EVIDENCE, readHealthClinicSelection, matchHealthClinicCoverage, healthClinicPlanKey } from './clinicCoverage';
import type { HealthCareMode } from '@/lib/types/health';
import { normalizeHealthPlanName } from './catalogText';
import { ISAPRES } from './rules';

export const HEALTH_MARKET_REGIONS = [
    [15, 'Arica y Parinacota'], [1, 'Tarapacá'], [2, 'Antofagasta'], [3, 'Atacama'],
    [4, 'Coquimbo'], [5, 'Valparaíso'], [13, 'Metropolitana'], [6, "O’Higgins"],
    [7, 'Maule'], [16, 'Ñuble'], [8, 'Biobío'], [9, 'Araucanía'],
    [14, 'Los Ríos'], [10, 'Los Lagos'], [11, 'Aysén'], [12, 'Magallanes'],
] as const;

export const HEALTH_MARKET_INSURERS = ISAPRES.filter(item => item.open);
const MODES: HealthCareMode[] = ['libre_eleccion', 'preferente', 'cerrado'];
export const HEALTH_MARKET_PAGE_SIZE = 12;
export const HEALTH_MARKET_SOURCE = 'https://www.superdesalud.gob.cl/tax-biblioteca-digital/datos-abiertos-de-isapres-6988/';

export interface HealthMarketPlan {
    isapreCode: number;
    code: string;
    name: string;
    careMode: HealthCareMode | null;
    period: string;
    regions: number[];
    priceUnit: 'UF' | 'Pesos' | '7%' | 'Otra';
    basePrice: number | null;
}

export interface HealthMarketFilters {
    clinic?: ReturnType<typeof readHealthClinicSelection>;
    insurer: number;
    region: number;
    mode: HealthCareMode | '';
    q: string;
    page: number;
}

export interface HealthMarketResponse {
    plans: HealthMarketPlan[];
    period: string | null;
    page: number;
    pages: number;
    total: number;
    catalogTotal: number;
    insurers: { code: number; total: number; networkPlans: number; documented: number }[];
}

type MarketRow = {
    isapre_code: number; plan_code: string; name: string; period: string;
    care_mode: string; regions: number[] | null; price_unit: string; base_price: unknown;
};

export function toMarketPlan(row: MarketRow): HealthMarketPlan {
    const unit = row.price_unit;
    const rawPrice = row.base_price;
    const price = typeof rawPrice === 'number' || (typeof rawPrice === 'string' && rawPrice.trim()) ? Number(rawPrice) : NaN;
    return {
        isapreCode: row.isapre_code, code: row.plan_code, name: normalizeHealthPlanName(row.name ?? ''),
        careMode: MODES.find(mode => mode === row.care_mode) ?? null, period: row.period,
        regions: row.regions ?? [],
        priceUnit: unit === 'UF' || unit === 'Pesos' || unit === '7%' ? unit : 'Otra',
        basePrice: Number.isFinite(price) && price > 0 ? price : null,
    };
}

export function parseHealthMarketFilters(params: URLSearchParams): HealthMarketFilters | null {
    const number = (key: string, fallback: number) => {
        const value = params.get(key);
        return value === null || value === '' ? fallback : /^\d{1,4}$/.test(value) ? Number(value) : NaN;
    };
    const insurer = number('insurer', 0);
    const region = number('region', 0);
    const page = number('page', 1);
    const mode = params.get('mode') ?? '';
    const q = (params.get('q') ?? '').trim();
    if ((insurer !== 0 && !HEALTH_MARKET_INSURERS.some(item => item.code === insurer)) ||
        (region !== 0 && !HEALTH_MARKET_REGIONS.some(([code]) => code === region)) ||
        !Number.isInteger(page) || page < 1 || page > 1000 ||
        (mode !== '' && !MODES.some(item => item === mode)) || q.length > 80) return null;
    const site = params.get('clinic') ?? '';
    const clinic = readHealthClinicSelection(site);
    if (clinic !== site || clinic === 'other') return null;
    return { ...(clinic ? { clinic } : {}), insurer, region, mode: mode as HealthMarketFilters['mode'], q, page };
}

function fold(value: string) {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function buildHealthMarketResponse(all: HealthMarketPlan[], period: string | null, filters: HealthMarketFilters): HealthMarketResponse {
    const insurerCounts = new Map(HEALTH_MARKET_INSURERS.map(({ code }) => [code, { code, total: 0, networkPlans: 0, documented: 0 }]));
    const reviewed = new Set(HEALTH_CLINIC_EVIDENCE.filter(item => item.catalogPeriod === period)
        .map(item => healthClinicPlanKey(item.isapreCode, item.planCode, item.catalogPeriod, item.careMode)));
    const query = fold(filters.q);
    const matching = all.filter(plan => {
        const counts = insurerCounts.get(plan.isapreCode);
        if (counts && plan.period === period) {
            counts.total++;
            if (plan.careMode === 'preferente' || plan.careMode === 'cerrado') {
                counts.networkPlans++;
                if (reviewed.has(healthClinicPlanKey(plan.isapreCode, plan.code, plan.period, plan.careMode))) counts.documented++;
            }
        }
        if (filters.clinic && (!plan.careMode || !matchHealthClinicCoverage(filters.clinic, { ...plan, careMode: plan.careMode }))) return false;
        return (!filters.insurer || plan.isapreCode === filters.insurer) &&
            (!filters.region || plan.regions.includes(filters.region)) &&
            (!filters.mode || plan.careMode === filters.mode) &&
            (!query || fold(plan.code).includes(query) || fold(plan.name).includes(query));
    });
    const pages = Math.max(1, Math.ceil(matching.length / HEALTH_MARKET_PAGE_SIZE));
    const page = Math.min(filters.page, pages);
    return {
        plans: matching.slice((page - 1) * HEALTH_MARKET_PAGE_SIZE, page * HEALTH_MARKET_PAGE_SIZE),
        period, page, pages, total: matching.length, catalogTotal: all.length,
        insurers: [...insurerCounts.values()],
    };
}
