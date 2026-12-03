import 'server-only';

import { isNormaConfigured, researchChileanLaw } from '@/lib/coco/normaResearch';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type {
    HealthAdvice, HealthAdvisorInput, HealthCareMode, HealthCoverageSummary, HealthPlan, HealthPlanFilters, HealthPlanListing, HealthPlanQuote,
    HealthPlanSearchResult,
} from '@/lib/types';
import {
    eligiblePlans, fonasaInsuranceScenarios, fonasaQuote, legalContributionClp, networkHospitalPct, pickAlternatives, quotePlan,
} from './pricing';
import { FALLBACK_UF, HEALTH_DISCLAIMER, HEALTH_SOURCES, ISAPRES, isapreInfo } from './rules';

/**
 * Asesor de salud del lado del servidor: lee los planes que carga
 * importHealthPlans y arma la comparación con el motor de pricing.ts.
 */

export class HealthAdvisorError extends Error {
    constructor(message: string, public status = 400) { super(message); }
}

const PLAN_COLUMNS = 'isapre_code, plan_code, name, period, selling, care_mode, regions, price_unit, base_price, ambulatory_pct, hospital_pct, annual_cap_uf, restricts_birth, restricted_services, coverage, last_adjustment, members';

type PlanRow = {
    isapre_code: number; plan_code: string; name: string; period: string; selling: boolean; care_mode: string;
    regions: number[] | null; price_unit: string; base_price: number; ambulatory_pct: number | null; hospital_pct: number | null;
    annual_cap_uf: number | null; restricts_birth: boolean; restricted_services: string[] | null; coverage: HealthCoverageSummary | null;
    last_adjustment: string | null; members: number;
};

function mapPlan(row: PlanRow): HealthPlan {
    const unit = row.price_unit === 'UF' || row.price_unit === 'Pesos' || row.price_unit === '7%' ? row.price_unit : 'Otra';
    return {
        isapreCode: row.isapre_code,
        isapreName: isapreInfo(row.isapre_code)?.name ?? `Isapre ${row.isapre_code}`,
        code: row.plan_code,
        name: row.name,
        selling: row.selling,
        careMode: (['libre_eleccion', 'preferente', 'cerrado'].includes(row.care_mode) ? row.care_mode : 'libre_eleccion') as HealthCareMode,
        regions: row.regions ?? [],
        priceUnit: unit,
        basePrice: Number(row.base_price),
        ambulatoryPct: row.ambulatory_pct === null ? null : Number(row.ambulatory_pct),
        hospitalPct: row.hospital_pct === null ? null : Number(row.hospital_pct),
        annualCapUf: row.annual_cap_uf === null ? null : Number(row.annual_cap_uf),
        restrictsBirth: row.restricts_birth,
        restrictedServices: row.restricted_services ?? [],
        coverage: row.coverage,
        lastAdjustment: row.last_adjustment,
        members: row.members,
        period: row.period,
    };
}

const plausibleUf = (value: unknown): value is number => typeof value === 'number' && value > 30_000 && value < 60_000;
let cachedUf: { value: number; date: string; at: number } | null = null;

/**
 * UF del día: primero Norma (registro oficial del SII), después mindicador.cl,
 * y si ninguna responde, el respaldo de rules.ts. Se guarda 6 horas en memoria.
 */
export async function getUfValue(): Promise<{ value: number; date: string; fallback: boolean }> {
    if (cachedUf && Date.now() - cachedUf.at < 21_600_000) return { value: cachedUf.value, date: cachedUf.date, fallback: false };
    const remember = (value: number, date: string) => {
        cachedUf = { value, date, at: Date.now() };
        return { value, date, fallback: false };
    };
    if (isNormaConfigured()) {
        const norma = await researchChileanLaw({ source: 'indicadores' }) as { result?: { indicadores?: { unidad?: string; valor?: number; vigenteDesde?: string }[] } };
        const uf = norma.result?.indicadores?.find(item => item.unidad === 'UF');
        if (uf && plausibleUf(uf.valor)) return remember(uf.valor, String(uf.vigenteDesde ?? '').slice(0, 10));
    }
    try {
        const response = await fetch('https://mindicador.cl/api/uf', { next: { revalidate: 21_600 }, signal: AbortSignal.timeout(4000) });
        if (response.ok) {
            const data = await response.json() as { serie?: { fecha?: string; valor?: number }[] };
            const latest = data.serie?.[0];
            if (plausibleUf(latest?.valor)) return remember(latest.valor, String(latest.fecha ?? '').slice(0, 10));
        }
    } catch {
        // Sin red o la fuente no respondió: se usa el respaldo.
    }
    return { value: FALLBACK_UF.value, date: FALLBACK_UF.date, fallback: true };
}

export async function findHealthPlan(isapreCode: number, code: string): Promise<HealthPlan | null> {
    const { data, error } = await supabaseAdmin.from('health_plans').select(PLAN_COLUMNS)
        .eq('isapre_code', isapreCode).ilike('plan_code', code.trim()).maybeSingle();
    if (error) throw error;
    return data ? mapPlan(data as PlanRow) : null;
}

/** Busca por código o por nombre (para que la persona encuentre el plan de su cartola). */
export async function searchHealthPlans(query: string, isapreCode?: number): Promise<HealthPlanSearchResult[]> {
    const text = query.trim().replace(/[%,()]/g, ' ').slice(0, 60);
    if (text.length < 2) return [];
    let request = supabaseAdmin.from('health_plans').select('isapre_code, plan_code, name, selling, base_price, price_unit')
        .or(`plan_code.ilike.%${text}%,name.ilike.%${text}%`).order('members', { ascending: false }).limit(12);
    if (isapreCode) request = request.eq('isapre_code', isapreCode);
    const { data, error } = await request;
    if (error) throw error;
    return (data ?? []).map(row => ({
        isapreCode: row.isapre_code, isapreName: isapreInfo(row.isapre_code)?.name ?? `Isapre ${row.isapre_code}`,
        code: row.plan_code, name: row.name, selling: row.selling, basePrice: Number(row.base_price), priceUnit: row.price_unit,
    }));
}

async function loadCandidates(region: number): Promise<HealthPlan[]> {
    const open = ISAPRES.filter(isapre => isapre.open).map(isapre => isapre.code);
    const plans: HealthPlan[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabaseAdmin.from('health_plans').select(PLAN_COLUMNS)
            .eq('selling', true).eq('price_unit', 'UF').in('isapre_code', open).contains('regions', [region])
            .order('plan_code').range(from, from + 999);
        if (error) throw error;
        plans.push(...(data as PlanRow[]).map(mapPlan));
        if (!data || data.length < 1000) break;
    }
    return plans;
}

export function validateAdvisorInput(raw: unknown): HealthAdvisorInput {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const beneficiaries = Array.isArray(input.beneficiaries) ? input.beneficiaries.slice(0, 12).flatMap(item => {
        const value = item as Record<string, unknown>;
        const age = Number(value?.age);
        if (!Number.isFinite(age) || age < 0 || age > 120) return [];
        return [{ age: Math.floor(age), role: value.role === 'cotizante' ? 'cotizante' as const : 'carga' as const }];
    }) : [];
    if (!beneficiaries.some(item => item.role === 'cotizante')) throw new HealthAdvisorError('Indica la edad de quien cotiza.');
    if (beneficiaries.filter(item => item.role === 'cotizante').length > 1) throw new HealthAdvisorError('Un contrato tiene un solo cotizante: el resto son cargas.');
    const income = Number(input.taxableIncome);
    if (!Number.isFinite(income) || income < 0 || income > 100_000_000) throw new HealthAdvisorError('Indica tu renta imponible mensual en pesos.');
    const region = Number(input.region);
    if (!Number.isInteger(region) || region < 1 || region > 16) throw new HealthAdvisorError('Elige tu región.');
    const usage = input.usage as Record<string, unknown> | undefined;
    const level = (value: unknown) => Math.min(3, Math.max(0, Math.round(Number(value) || 0)));
    const modes = Array.isArray(input.careModes) ? input.careModes.filter((mode): mode is HealthCareMode => ['libre_eleccion', 'preferente', 'cerrado'].includes(String(mode))) : [];
    const current = input.currentPlan as Record<string, unknown> | null | undefined;
    const currentPlan = current && Number(current.isapreCode) && typeof current.code === 'string' && current.code.trim()
        ? { isapreCode: Number(current.isapreCode), code: current.code.trim().slice(0, 100) } : null;
    const positive = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 && n < 100 ? n : null; };
    return {
        beneficiaries, taxableIncome: Math.round(income), region,
        usage: usage ? { consultas: level(usage.consultas), examenes: level(usage.examenes), hospitalizacion: level(usage.hospitalizacion) } : undefined,
        preferredNetwork: typeof input.preferredNetwork === 'string' ? input.preferredNetwork.trim().slice(0, 60) : undefined,
        careModes: modes,
        needsBirthCoverage: input.needsBirthCoverage === true,
        currentPlan,
        currentMonthlyUf: positive(input.currentMonthlyUf),
        supplementaryPremiumUf: positive(input.supplementaryPremiumUf),
    };
}

const money = (value: number) => `$${Math.round(value).toLocaleString('es-CL')}`;

function verdictFor(current: HealthPlanQuote | null, alternatives: HealthPlanQuote[], legalClp: number, advice: Pick<HealthAdvice, 'fonasa' | 'fonasaWithInsurance'>): string {
    const cheaper = alternatives.find(item => item.monthlyClp < (current?.monthlyClp ?? Infinity));
    const fonasa = advice.fonasa.monthlyClp;
    const complementary = advice.fonasaWithInsurance.find(item => item.kind === 'complementario');
    if (current) {
        const extra = current.monthlyClp - legalClp;
        const parts = [`Hoy pagas ${money(current.monthlyClp)} al mes${extra > 0 ? `, ${money(extra)} sobre tu 7%` : ''}.`];
        if (cheaper && current.monthlyClp - cheaper.monthlyClp >= 5000) {
            parts.push(`Con ${cheaper.plan.isapreName} «${cheaper.plan.name}» pagarías ${money(current.monthlyClp - cheaper.monthlyClp)} menos al mes con cobertura comparable.`);
        } else {
            parts.push('No encontramos un plan claramente más barato con cobertura comparable: tu plan está bien precio.');
        }
        if (complementary && complementary.totalClp[1] < current.monthlyClp) {
            parts.push(`Fonasa más un seguro complementario costaría entre ${money(complementary.totalClp[0])} y ${money(complementary.totalClp[1])}: menos, pero con otra forma de atenderte.`);
        }
        return parts.join(' ');
    }
    const best = alternatives[0];
    if (!best) return `En Fonasa (tramo ${advice.fonasa.tramo}) pagarías tu 7%: ${money(fonasa)} al mes.`;
    return `Tu 7% es ${money(legalClp)}. En Fonasa pagas eso mismo; en isapre, el plan más conveniente que encontramos cuesta ${money(best.monthlyClp)}${best.outOfPocketClp > 0 ? ` (${money(best.outOfPocketClp)} de tu bolsillo)` : ''}.`;
}

/**
 * Lista planes en venta para una familia, como un comparador: precio real
 * para esa familia, ordenado por precio o por cobertura, con filtros.
 */
export async function listPlansForProfile(input: HealthAdvisorInput, filters: HealthPlanFilters = {}): Promise<HealthPlanListing> {
    const uf = await getUfValue();
    const legalClp = legalContributionClp(input.taxableIncome, uf.value);
    const quotes = eligiblePlans(await loadCandidates(input.region), input)
        .filter(plan => !filters.isapreCode || plan.isapreCode === filters.isapreCode)
        .map(plan => quotePlan(plan, input, uf.value, legalClp))
        .filter(quote => !filters.maxMonthlyClp || quote.monthlyClp <= filters.maxMonthlyClp)
        .filter(quote => !filters.minHospitalPct || (networkHospitalPct(quote.plan) ?? 0) >= filters.minHospitalPct);
    const sorted = filters.sort === 'cobertura'
        ? quotes.sort((a, b) => (b.coverageScore ?? 0) - (a.coverageScore ?? 0) || a.monthlyClp - b.monthlyClp)
        : quotes.sort((a, b) => a.monthlyClp - b.monthlyClp);
    const { data: load } = await supabaseAdmin.from('health_data_loads').select('period').order('loaded_at', { ascending: false }).limit(1).maybeSingle();
    return {
        ufValue: uf.value,
        legalContributionClp: legalClp,
        total: sorted.length,
        plans: sorted.slice(0, Math.min(Math.max(filters.limit ?? 8, 1), 15)),
        dataPeriod: load?.period ?? null,
    };
}

export async function buildHealthAdvice(input: HealthAdvisorInput): Promise<HealthAdvice> {
    const uf = await getUfValue();
    const legalClp = legalContributionClp(input.taxableIncome, uf.value);
    const plans = eligiblePlans(await loadCandidates(input.region), input);

    let current: HealthPlanQuote | null = null;
    if (input.currentPlan) {
        const plan = await findHealthPlan(input.currentPlan.isapreCode, input.currentPlan.code);
        if (plan) {
            current = quotePlan(plan, input, uf.value, legalClp);
            if (input.currentMonthlyUf) {
                current = { ...current, monthlyUf: input.currentMonthlyUf, monthlyClp: Math.round(input.currentMonthlyUf * uf.value),
                    outOfPocketClp: Math.round(input.currentMonthlyUf * uf.value) - legalClp, reasons: ['Precio tomado de tu cartola.'] };
            }
        }
    }
    const quotes = plans.map(plan => quotePlan(plan, input, uf.value, legalClp));
    const alternatives = pickAlternatives(quotes, current, legalClp, uf.value);
    const dependents = input.beneficiaries.filter(item => item.role === 'carga').length;
    const fonasa = fonasaQuote(input.taxableIncome, dependents, uf.value);
    const fonasaWithInsurance = fonasaInsuranceScenarios(input, uf.value);
    const { data: load } = await supabaseAdmin.from('health_data_loads').select('period').order('loaded_at', { ascending: false }).limit(1).maybeSingle();
    return {
        ufValue: uf.value,
        ufDate: uf.date,
        legalContributionClp: legalClp,
        current,
        alternatives,
        fonasa,
        fonasaWithInsurance,
        verdict: verdictFor(current, alternatives, legalClp, { fonasa, fonasaWithInsurance }),
        dataPeriod: load?.period ?? null,
        sources: [...HEALTH_SOURCES],
        disclaimer: HEALTH_DISCLAIMER + (uf.fallback ? ` UF de respaldo del ${uf.date}: no pudimos leer la del día.` : ''),
    };
}
