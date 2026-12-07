import 'server-only';

import { isNormaConfigured, researchChileanLaw } from '@/lib/coco/normaResearch';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type {
    HealthAdvice, HealthAdvisorInput, HealthCareMode, HealthCoverageSummary, HealthPlan, HealthPlanBenefits, HealthPlanFilters, HealthPlanListing, HealthPlanQuote,
    HealthPlanSearchResult,
} from '@/lib/types';
import {
    eligiblePlans, fonasaInsuranceScenarios, fonasaQuote, hasComparableCoverage, legalContributionClp, networkHospitalPct, pickAlternatives, quotePlan,
} from './pricing';
import { FALLBACK_UF, HEALTH_DISCLAIMER, HEALTH_SOURCES, ISAPRES, isapreInfo } from './rules';
import { normalizeHealthPlanName } from './catalogText';
import { matchHealthClinicCoverage, readHealthClinicSelection } from './clinicCoverage';
import { filterHealthComparisonGoal } from './comparisonGoal';
import { healthHouseholdNotices } from './notices';

/**
 * Asesor de salud del lado del servidor: lee los planes que carga
 * importHealthPlans y arma la comparación con el motor de pricing.ts.
 */

export class HealthAdvisorError extends Error {
    constructor(message: string, public status = 400) { super(message); }
}

const PLAN_COLUMNS = 'isapre_code, plan_code, name, period, selling, care_mode, regions, price_unit, base_price, ambulatory_pct, hospital_pct, annual_cap_uf, restricts_birth, restricted_services, coverage, benefits, last_adjustment, members';
let benefitsColumn = true;

/**
 * Corre una lectura de planes con todas las columnas. Si la base todavía no
 * tiene «benefits» (migración 20261206010000 sin aplicar), repite sin ella
 * para que el asesor siga funcionando mientras tanto.
 */
async function withPlanColumns<R extends { error: { code?: string; message: string } | null }>(run: (columns: string) => PromiseLike<R>): Promise<R> {
    if (benefitsColumn) {
        const result = await run(PLAN_COLUMNS);
        if (!(result.error?.code === '42703' && result.error.message.includes('benefits'))) return result;
        benefitsColumn = false;
    }
    return run(PLAN_COLUMNS.replace(' benefits,', ''));
}

type PlanRow = {
    isapre_code: number; plan_code: string; name: string; period: string; selling: boolean; care_mode: string;
    regions: number[] | null; price_unit: string; base_price: number; ambulatory_pct: number | null; hospital_pct: number | null;
    annual_cap_uf: number | null; restricts_birth: boolean; restricted_services: string[] | null; coverage: HealthCoverageSummary | null;
    benefits: HealthPlanBenefits | null; last_adjustment: string | null; members: number;
};

function mapPlan(row: PlanRow): HealthPlan {
    const unit = row.price_unit === 'UF' || row.price_unit === 'Pesos' || row.price_unit === '7%' ? row.price_unit : 'Otra';
    return {
        isapreCode: row.isapre_code,
        isapreName: isapreInfo(row.isapre_code)?.name ?? `Isapre ${row.isapre_code}`,
        code: row.plan_code,
        name: normalizeHealthPlanName(row.name),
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
        benefits: row.benefits ?? null,
        lastAdjustment: row.last_adjustment,
        members: row.members,
        period: row.period,
    };
}

const chileDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plausibleUf = (value: unknown): value is number => typeof value === 'number' && value > 30_000 && value < 60_000;
let cachedUf: { value: number; date: string; at: number } | null = null;

/**
 * UF del día: primero Norma (registro oficial del SII), después mindicador.cl,
 * y si ninguna responde, el respaldo de rules.ts. Se guarda 6 horas en memoria.
 */
export async function getUfValue(): Promise<{ value: number; date: string; fallback: boolean }> {
    if (cachedUf && cachedUf.date === chileDate() && Date.now() - cachedUf.at < 21_600_000) return { value: cachedUf.value, date: cachedUf.date, fallback: false };
    const remember = (value: number, date: string) => {
        cachedUf = { value, date, at: Date.now() };
        return { value, date, fallback: false };
    };
    const today = chileDate();
    try {
        if (isNormaConfigured()) {
            const norma = await researchChileanLaw({ source: 'indicadores' }) as { result?: { indicadores?: { unidad?: string; valor?: number; vigenteDesde?: string }[] } };
            const uf = norma.result?.indicadores?.find(item => item.unidad === 'UF');
            const date = String(uf?.vigenteDesde ?? '').slice(0, 10);
            if (uf && plausibleUf(uf.valor) && date === today) return remember(uf.valor, date);
        }
    } catch {
        // The next source may still have the official value for the requested day.
    }
    try {
        const response = await fetch('https://mindicador.cl/api/uf', { next: { revalidate: 21_600 }, signal: AbortSignal.timeout(4000) });
        if (response.ok) {
            const data = await response.json() as { serie?: { fecha?: string; valor?: number }[] };
            const latest = data.serie?.find(item => item.fecha?.slice(0, 10) === today);
            if (plausibleUf(latest?.valor)) return remember(latest.valor, today);
        }
    } catch {
        // Sin red o la fuente no respondió: se usa el respaldo.
    }
    return { value: FALLBACK_UF.value, date: FALLBACK_UF.date, fallback: true };
}

export async function findHealthPlan(isapreCode: number, code: string): Promise<HealthPlan | null> {
    const { data, error } = await withPlanColumns(columns => supabaseAdmin.from('health_plans').select(columns)
        .eq('isapre_code', isapreCode).eq('plan_code', code.trim()).maybeSingle());
    if (error) throw error;
    return data ? mapPlan(data as unknown as PlanRow) : null;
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
        code: row.plan_code, name: normalizeHealthPlanName(row.name), selling: row.selling, basePrice: Number(row.base_price), priceUnit: row.price_unit,
    }));
}

async function loadCandidates(region: number): Promise<HealthPlan[]> {
    const open = ISAPRES.filter(isapre => isapre.open).map(isapre => isapre.code);
    const plans: HealthPlan[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await withPlanColumns(columns => supabaseAdmin.from('health_plans').select(columns)
            .eq('selling', true).eq('price_unit', 'UF').in('isapre_code', open).contains('regions', [region])
            .order('plan_code').order('isapre_code').range(from, from + 999));
        if (error) throw error;
        plans.push(...(data as unknown as PlanRow[]).map(mapPlan));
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
    const positive = (value: unknown, label: string) => {
        if (value == null || value === '') return null;
        const parsed = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 500) throw new HealthAdvisorError(`${label}: ingresa un valor entre 0 y 500 UF.`);
        return parsed;
    };
    const reportedClp = input.currentMonthlyClp;
    if (reportedClp != null && (typeof reportedClp !== 'number' || !Number.isInteger(reportedClp) || reportedClp <= 0 || reportedClp > 30_000_000)) {
        throw new HealthAdvisorError('Precio actual: ingresa pesos enteros y mayores a cero.');
    }
    const monthlyUf = positive(input.currentMonthlyUf, "Precio actual");
    if (reportedClp != null && monthlyUf !== null) throw new HealthAdvisorError('Indica tu precio en pesos o en UF, no en las dos monedas.');
    const goal = input.goal;
    if (goal !== undefined && goal !== 'balanced' && goal !== 'save' && goal !== 'clinic' && goal !== 'coverage') {
        throw new HealthAdvisorError('Elige una prioridad válida.');
    }
    const selectedClinic = typeof input.clinicId === 'string' ? readHealthClinicSelection(input.clinicId) : '';
    if (goal === 'clinic' && (!selectedClinic || selectedClinic === 'other')) {
        throw new HealthAdvisorError('Elige una clínica o sede con fichas revisadas.');
    }
    const baselineSystem = input.baselineSystem === 'isapre' || input.baselineSystem === 'fonasa' || input.baselineSystem === 'none'
        ? input.baselineSystem : undefined;
    return {
        ...(goal ? { goal } : {}),
        ...(selectedClinic && selectedClinic !== 'other' ? { clinicId: selectedClinic } : {}),
        ...(baselineSystem ? { baselineSystem } : {}),
        beneficiaries, taxableIncome: Math.round(income), region,
        usage: usage ? { consultas: level(usage.consultas), examenes: level(usage.examenes), hospitalizacion: level(usage.hospitalizacion) } : undefined,
        preferredNetwork: typeof input.preferredNetwork === 'string' ? input.preferredNetwork.trim().slice(0, 60) : undefined,
        careModes: modes,
        needsBirthCoverage: input.needsBirthCoverage === true,
        currentPlan,
        currentMonthlyUf: monthlyUf,
        ...(typeof reportedClp === 'number' ? { currentMonthlyClp: reportedClp } : {}),
        supplementaryPremiumUf: positive(input.supplementaryPremiumUf, "Prima del seguro"),
    };
}

const money = (value: number) => `$${Math.round(value).toLocaleString('es-CL')}`;

export function verdictFor(current: HealthPlanQuote | null, reportedClp: number | null, alternatives: HealthPlanQuote[], legalClp: number, usage: HealthAdvisorInput['usage']): string {
    if (current) {
        const label = reportedClp !== null ? 'El precio que ingresaste es de' : 'Estimamos el precio de tu plan en';
        const comparable = alternatives.find(item => current.monthlyClp - item.monthlyClp >= 5000 && hasComparableCoverage(item, current, usage));
        const parts = [`${label} ${money(current.monthlyClp)} al mes.`];
        if (comparable) {
            parts.push(`${comparable.plan.isapreName} «${comparable.plan.name}» tiene una estimación ${money(current.monthlyClp - comparable.monthlyClp)} menor al mes en la misma modalidad y período de catálogo. Eso no significa que la red, los topes o los copagos sean iguales.`);
        } else {
            parts.push('Revisa el costo y las condiciones por separado: un menor precio publicado no garantiza menor gasto ni la misma cobertura.');
        }
        return parts.join(' ');
    }
    if (reportedClp !== null) return `Ingresaste ${money(reportedClp)} al mes para tu plan actual. Puedes comparar los montos de la tabla, pero sin identificar tu plan no podemos comparar su cobertura.`;
    return `El 7% referencial del mes es ${money(legalClp)}. Revisa las opciones y sus diferencias en la tabla; no podemos comparar la cobertura con un plan actual no identificado.`;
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

    const reportedClp = input.currentMonthlyClp ?? (input.currentMonthlyUf != null ? Math.round(input.currentMonthlyUf * uf.value) : null);
    let current: HealthPlanQuote | null = null;
    if (input.currentPlan) {
        const plan = await findHealthPlan(input.currentPlan.isapreCode, input.currentPlan.code);
        if (plan) {
            current = quotePlan(plan, input, uf.value, legalClp);
            if (reportedClp !== null) {
                current = { ...current, monthlyUf: input.currentMonthlyUf ?? reportedClp / uf.value, monthlyClp: reportedClp,
                    outOfPocketClp: Math.max(0, reportedClp - legalClp), reasons: ['Precio informado por ti.'] };
            }
        }
    }
    const quotes = plans.map(plan => quotePlan(plan, input, uf.value, legalClp));
    const dependents = input.beneficiaries.filter(item => item.role === 'carga').length;
    const fonasa = fonasaQuote(input.taxableIncome, dependents, uf.value);
    const rank = filterHealthComparisonGoal(quotes, current, reportedClp, fonasa.monthlyClp, input);
    const alternatives = rank?.alternatives ?? pickAlternatives(quotes, current, legalClp, uf.value, input.usage, reportedClp);
    const clinicScoped = input.goal === 'clinic' && Boolean(input.clinicId);
    const noticeCandidates = clinicScoped && input.clinicId
        ? quotes.filter(quote => matchHealthClinicCoverage(input.clinicId!, quote.plan))
        : quotes;
    const fonasaWithInsurance = fonasaInsuranceScenarios(input, uf.value);
    const { data: load } = await supabaseAdmin.from('health_data_loads').select('period').order('loaded_at', { ascending: false }).limit(1).maybeSingle();
    return {
        ufValue: uf.value,
        ufDate: uf.date,
        legalContributionClp: legalClp,
        current,
        currentReportedMonthlyClp: reportedClp,
        currentPlanNotFound: Boolean(input.currentPlan && !current),
        alternatives,
        ...(rank ? { goalResult: rank.goalResult } : {}),
        fonasa,
        fonasaWithInsurance,
        verdict: verdictFor(current, reportedClp, alternatives, legalClp, input.usage),
        notices: healthHouseholdNotices({
            beneficiaries: input.beneficiaries,
            onIsapre: input.baselineSystem === 'isapre' || Boolean(current),
            plan: current?.plan ?? null,
            ufValue: uf.value,
            candidates: noticeCandidates,
            current,
            reportedClp,
            usage: input.usage,
            todayYearMonth: chileDate().slice(0, 7),
            clinicScoped,
        }),
        dataPeriod: load?.period ?? null,
        sources: [...HEALTH_SOURCES],
        disclaimer: HEALTH_DISCLAIMER + (uf.fallback ? ` UF de respaldo del ${uf.date}: no pudimos leer la del día.` : ''),
    };
}
