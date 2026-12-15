import { HEALTH_VERIFIED_CLINICS, matchHealthClinicCoverage } from './clinicCoverage';
import { HEALTH_MARKET_INSURERS, type HealthMarketPlan } from './market';

function words(value: string) {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
        .split(/[^a-z0-9]+/).filter(word => word && !['clinica', 'de', 'la', 'del'].includes(word));
}

export function clinicLookup(plans: HealthMarketPlan[], period: string | null, site: string, code = '', insurer = '') {
    const query = words(site);
    const choices = HEALTH_VERIFIED_CLINICS.filter(branch =>
        query.every(word => words(branch.label).includes(word)));
    const exact = HEALTH_VERIFIED_CLINICS.find(branch => 'id:' + branch.id === site);
    const selected = exact ?? (choices.length === 1 ? choices[0] : undefined);
    if (!selected) return {
        message: choices.length ? 'Pregunta qué sede y usa su id exacto.' : 'Sede sin ficha identificada. No se puede concluir exclusión.',
        choices: choices.map(branch => ({ ...branch, id: 'id:' + branch.id })),
    };
    const results = plans.flatMap(plan => {
        if (plan.period !== period || !plan.careMode || (code && plan.code !== code.trim().toUpperCase())) return [];
        const company = HEALTH_MARKET_INSURERS.find(item => item.code === plan.isapreCode);
        if (!company || (insurer && words(company.name).join('') !== words(insurer).join(''))) return [];
        const evidence = matchHealthClinicCoverage(selected.id, { ...plan, careMode: plan.careMode });
        return evidence ? [{ isapre: company.name, ...evidence }] : [];
    });
    return {
        period, selected, total: results.length, results: results.slice(0, 10),
        message: results.length ? 'Cita ficha, página y período. Distingue grupos parciales, hospitalización y atención ambulatoria. Revisa condiciones y topes. Si hay más de diez resultados pide filtrar.'
            : 'Sin ficha verificada para esta búsqueda en el catálogo activo. Confirma con la isapre. No implica exclusión.',
    };
}
