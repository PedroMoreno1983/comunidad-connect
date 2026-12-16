import { HEALTH_VERIFIED_CLINICS, healthClinicEvidenceFor, matchMarketClinicSheet } from './clinicCoverage';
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
        const evidence = matchMarketClinicSheet(selected.id, { ...plan, careMode: plan.careMode });
        return evidence ? [{ isapre: company.name, ...evidence }] : [];
    });
    const reference = !results.length && code && period ? healthClinicEvidenceFor(selected.id).find(row =>
        row.externalCopy && row.catalogPeriod !== period && row.planCode === code.trim().toUpperCase()
        && (!insurer || HEALTH_MARKET_INSURERS.some(company => company.code === row.isapreCode
            && words(company.name).join('') === words(insurer).join('')))) : undefined;
    const first = results.filter((row, index) => results.findIndex(item => item.isapreCode === row.isapreCode) === index);
    return {
        ...(reference ? { otherPeriod: { period: reference.catalogPeriod, source: reference.sourceUrl, code: reference.planCode,
            warning: 'Solo referencia de otro período. No atribuir porcentajes ni disponibilidad al catálogo activo.' } } : {}),
        period, selected, total: results.length, results: [...first, ...results.filter(row => !first.includes(row))].slice(0, 30),
        message: results.length ? 'Cita ficha, página y período. Distingue grupos parciales, hospitalización y atención ambulatoria. Revisa condiciones y topes. Si hay más de treinta resultados pide filtrar.'
            : 'Sin ficha verificada para esta búsqueda en el catálogo activo. Confirma con la isapre. No implica exclusión.',
    };
}

/** Explicit site requests can be answered even when the model cannot call tools. */
export function parseClinicQuestion(message: string) {
    const text = ' ' + words(message).join(' ') + ' ';
    if (!/ (cobertura|cubre|cubren|planes|bonifica|bonificacion|isapre|plan) /.test(text)
        || !/ (hospital|clinica|indisa|redsalud|bupa|davila) /i.test(' ' + message.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ')) return null;
    const includes = (label: string) => text.includes(' ' + words(label).join(' ') + ' ');
    const sites = HEALTH_VERIFIED_CLINICS.filter(site => includes(site.label));
    const companies = HEALTH_MARKET_INSURERS.filter(company => includes(company.name));
    const codes = message.toUpperCase().match(/\b(?:[A-Z0-9]+(?:-[A-Z0-9]+)+|[A-Z]{2,8}\d{4,10}(?:[A-Z]\d?)?)\b/g) ?? [];
    if (companies.length > 1 || codes.length > 1 || /\b(fonasa|urgencia|urgencias|ges|caec)\b/i.test(message)) return null;
    const precise = sites.filter(site => !sites.some(other => other !== site && other.label.startsWith(site.label + ' ')));
    if (precise.length > 1) return null;
    const site = precise[0];
    if (!site || site.id === 'davila') {
        const network = ['indisa', 'redsalud', 'davila'].find(includes);
        return network ? { site: network, code: codes[0], insurer: companies[0]?.name } : null;
    }
    return { site: 'id:' + site.id, code: codes[0], insurer: companies[0]?.name };
}

export function clinicAnswer(plans: HealthMarketPlan[], period: string | null, query: NonNullable<ReturnType<typeof parseClinicQuestion>>) {
    const data = clinicLookup(plans, period, query.site, query.code, query.insurer);
    const link = '[Abrir el comparador](/resident/salud)';
    if (data.choices) return '¿Qué sede quieres revisar? ' + data.choices.map(item => item.label).join(' o ') + '.';
    const heading = '**' + data.selected.label + '** · Catálogo ' + (period ? period.slice(4) + '/' + period.slice(0, 4) : 'sin período disponible');
    if (data.otherPeriod) {
        const other = data.otherPeriod;
        return heading + '\n\nSin ficha verificada para este corte. Existe una [copia externa de ' + other.code
            + '](' + other.source + ') del catálogo ' + other.period.slice(4) + '/' + other.period.slice(0, 4)
            + '. No confirma disponibilidad ni cobertura para el período activo. ' + link;
    }
    if (!data.total) return heading + '\n\n' + data.message + ' ' + link;
    const rows = data.results.slice(0, 4).map(row => {
        const hospital = row.hospitalPartialPct != null ? 'Solo algunas prestaciones hospitalarias ' + row.hospitalPartialPct + ' %'
            : row.hospitalAndMajorOutpatientPct == null ? 'Hospitalización sin confirmar'
            : (row.hospitalOnly ? 'Hospitalización ' : 'Hospitalización y cirugía mayor ambulatoria ') + row.hospitalAndMajorOutpatientPct + ' %';
        const outpatient = row.outpatientPct == null ? 'atención ambulatoria sin confirmar' : 'grupo ambulatorio ' + row.outpatientPct + ' %';
        return '**' + row.isapre + ' · ' + row.planCode + '** — ' + hospital + ', ' + outpatient + '. '
            + '[Ficha, pág. ' + row.sourcePage + '](' + row.sourceUrl + '). '
            + [...(row.conditions ?? []), ...(row.limits ?? [])].join(' ');
    });
    return [heading, ...rows, (data.total > 4 ? 'Muestro 4 de ' + data.total + ' planes. ' : '')
        + 'Confirma la prestación, vigencia y topes con la isapre. ' + link].join('\n\n');
}
