import 'server-only';

/** Ejecutores de herramientas de CoCo: asesor de salud. Devuelven NOT_HANDLED si la herramienta no es de este dominio. */
import { PUBLIC_SITE_URL } from '@/lib/config';
import { HealthAdvisorError, buildHealthAdvice, listPlansForProfile, searchHealthPlans, validateAdvisorInput } from '@/lib/health/advisor';
import { findHealthTopics } from '@/lib/health/knowledge';
import { CARE_MODE_INFO, isapreCodeFromName } from '@/lib/health/rules';
import type { HealthPlanQuote } from '@/lib/types';
import { NOT_HANDLED, UserContext } from '../shared';

const USAGE = {
    bajo: { consultas: 1, examenes: 1, hospitalizacion: 0 },
    medio: { consultas: 2, examenes: 2, hospitalizacion: 1 },
    alto: { consultas: 3, examenes: 3, hospitalizacion: 3 },
};

function summarizeQuote(quote: HealthPlanQuote) {
    const mode = CARE_MODE_INFO[quote.plan.careMode];
    return {
        isapre: quote.plan.isapreName, plan: quote.plan.name, code: quote.plan.code,
        monthly_clp: quote.monthlyClp, monthly_uf: quote.monthlyUf, out_of_pocket_clp: quote.outOfPocketClp,
        coverage_pct: quote.coverageScore,
        coverage_in_network: quote.plan.careMode === 'libre_eleccion'
            ? (quote.plan.coverage ?? { ambulatoria: quote.plan.ambulatoryPct, hospitalaria: quote.plan.hospitalPct })
            : { ambulatoria: quote.plan.ambulatoryPct, hospitalaria: quote.plan.hospitalPct },
        hospital_pct_outside_network: quote.outsideNetworkPct,
        care_mode: mode.label, care_mode_note: mode.note, annual_cap_uf: quote.plan.annualCapUf,
        reasons: quote.reasons, warnings: quote.warnings,
    };
}

function profileFrom(raw: Record<string, unknown>) {
    const dependents = String(raw.dependents_ages ?? '').split(/[,;\s]+/).filter(Boolean).map(Number)
        .filter(age => Number.isFinite(age) && age >= 0 && age <= 120);
    return [{ age: raw.cotizante_age, role: 'cotizante' }, ...dependents.map(age => ({ age, role: 'carga' }))];
}

export async function executeHealthTool(name: string, input: Record<string, string>, userCtx: UserContext): Promise<unknown> {
    const raw = input as Record<string, unknown>;
    switch (name) {
        case 'health_search_plans': {
            try {
                const careMode = ['libre_eleccion', 'preferente', 'cerrado'].includes(String(raw.care_mode)) ? [raw.care_mode] : [];
                const input = validateAdvisorInput({
                    beneficiaries: profileFrom(raw), taxableIncome: raw.taxable_income ?? 0, region: raw.region,
                    preferredNetwork: raw.preferred_network, careModes: careMode,
                    needsBirthCoverage: raw.needs_birth_coverage === true || raw.needs_birth_coverage === 'true',
                });
                const listing = await listPlansForProfile(input, {
                    isapreCode: isapreCodeFromName(raw.isapre),
                    maxMonthlyClp: Number(raw.max_monthly_clp) > 0 ? Number(raw.max_monthly_clp) : undefined,
                    minHospitalPct: Number(raw.min_hospital_pct) > 0 ? Number(raw.min_hospital_pct) : undefined,
                    sort: raw.sort === 'cobertura' ? 'cobertura' : 'precio',
                    limit: Number(raw.limit) || undefined,
                });
                const base = userCtx.channel === 'whatsapp' ? PUBLIC_SITE_URL : '';
                return {
                    total_matching: listing.total,
                    plans: listing.plans.map(summarizeQuote),
                    uf: listing.ufValue,
                    legal_7pct_clp: Number(raw.taxable_income) > 0 ? listing.legalContributionClp : null,
                    care_modes: Object.values(CARE_MODE_INFO),
                    data_period: listing.dataPeriod,
                    note: 'Precios para esa familia con la Tabla de Factores Única y la prima GES 2026; la isapre confirma el precio final (puede sumar CAEC). Explica la modalidad de cada plan: no es lo mismo libre elección que un plan cerrado.',
                    link: `${base}/resident/salud`,
                };
            } catch (error) {
                if (error instanceof HealthAdvisorError) return { error: error.message };
                throw error;
            }
        }
        case 'health_compare_plans': {
            const isapreCode = isapreCodeFromName(raw.current_isapre);
            const usage = USAGE[String(raw.usage ?? '') as keyof typeof USAGE];
            try {
                const advice = await buildHealthAdvice(validateAdvisorInput({
                    beneficiaries: profileFrom(raw),
                    taxableIncome: raw.taxable_income, region: raw.region, usage,
                    preferredNetwork: raw.preferred_network,
                    needsBirthCoverage: raw.needs_birth_coverage === true || raw.needs_birth_coverage === 'true',
                    currentPlan: isapreCode && raw.current_plan_code ? { isapreCode, code: raw.current_plan_code } : null,
                    currentMonthlyUf: raw.current_monthly_uf,
                    supplementaryPremiumUf: raw.supplementary_premium_uf,
                }));
                const base = userCtx.channel === 'whatsapp' ? PUBLIC_SITE_URL : '';
                return {
                    verdict: advice.verdict,
                    uf: { value: advice.ufValue, date: advice.ufDate },
                    legal_7pct_clp: advice.legalContributionClp,
                    current_plan: advice.current ? summarizeQuote(advice.current)
                        : raw.current_plan_code ? 'No encontré ese plan: pide el código exacto de la cartola o usa health_find_plan.' : null,
                    alternatives: advice.alternatives.map(summarizeQuote),
                    fonasa: advice.fonasa,
                    fonasa_with_insurance: advice.fonasaWithInsurance,
                    data_period: advice.dataPeriod,
                    sources: advice.sources,
                    disclaimer: advice.disclaimer,
                    link: `${base}/resident/salud`,
                };
            } catch (error) {
                if (error instanceof HealthAdvisorError) return { error: error.message };
                throw error;
            }
        }
        case 'health_find_plan': {
            const plans = await searchHealthPlans(String(raw.query ?? ''), isapreCodeFromName(raw.isapre));
            return plans.length ? { plans }
                : { plans: [], message: 'No encontré planes con ese código o nombre. Pide el código exacto que aparece en la cartola o el contrato.' };
        }
        case 'health_explain':
            return { topics: findHealthTopics(String(raw.topic ?? '')), note: 'Para fallos, dictámenes o un caso concreto, usa research_chilean_law.' };
        default:
            return NOT_HANDLED;
    }
}
