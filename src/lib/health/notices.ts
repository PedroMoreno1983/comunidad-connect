import type { HealthBeneficiary, HealthNotice, HealthPlan, HealthPlanQuote, HealthUsageProfile } from '@/lib/types';
import { hasComparableCoverage, tfuFactor } from './pricing';
import { ADEQUACY_CAP_RATE_2026, TFU_BRACKETS } from './rules';

/**
 * Avisos del hogar después de comparar. Tres casos, todos con la misma
 * cautela del resto del asesor: no prometen la misma red ni un contrato.
 *
 * - Tramo de edad: solo si el próximo cumpleaños cruza un tramo de la Tabla
 *   de Factores Única, o si una carga cumple 2 años y empieza a pagar precio base.
 *   No tenemos el mes de nacimiento.
 * - Adecuación: solo si la ficha del plan identificado marca una última
 *   adecuación de hace al menos 11 meses. La carta sigue el aniversario del
 *   contrato, no esa fecha del catálogo.
 * - Plan más barato: mismo corte y modalidad, porcentajes publicados que no
 *   bajan más de 2 puntos en lo que la persona marcó, y un ahorro de al menos
 *   $15.000 y del 8 % del monto de referencia.
 */

const CLEAR_SAVING_CLP = 15_000;
const CLEAR_SAVING_RATE = 0.08;
const ADEQUACY_NOTICE_AFTER_MONTHS = 11;
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export interface HealthNoticeInput {
    beneficiaries: HealthBeneficiary[];
    /** La persona está en una isapre: lo dijo o identificamos su plan. */
    onIsapre: boolean;
    plan: HealthPlan | null;
    ufValue: number;
    /** Planes ya filtrados. Si la prioridad es una clínica, solo los de esa sede. */
    candidates: HealthPlanQuote[];
    current: HealthPlanQuote | null;
    reportedClp: number | null;
    usage?: HealthUsageProfile;
    /** Mes civil en Chile, YYYY-MM. */
    todayYearMonth: string;
    /** La lista de candidatos ya se limitó a la sede elegida. */
    clinicScoped?: boolean;
}

export function healthHouseholdNotices(input: HealthNoticeInput): HealthNotice[] {
    const ages = input.onIsapre ? ageNotices(input.beneficiaries, input.plan, input.ufValue) : [];
    const adequacy = input.onIsapre ? adequacyNotice(input.plan, input.todayYearMonth) : null;
    const better = betterPlanNotice(input);
    return [...(better ? [better] : []), ...ages, ...(adequacy ? [adequacy] : [])];
}

function ageNotices(beneficiaries: HealthBeneficiary[], plan: HealthPlan | null, ufValue: number): HealthNotice[] {
    const seenAges = new Map<number, number>();
    return beneficiaries.flatMap((person, index) => {
        const change = upcomingFactorChange(person);
        if (!change) return [];
        const duplicate = person.role === 'carga' ? (seenAges.get(person.age) ?? 0) : 0;
        if (person.role === 'carga') seenAges.set(person.age, duplicate + 1);
        return [ageNotice(person, change, duplicate > 0, plan, ufValue, index)];
    });
}

function upcomingFactorChange(person: HealthBeneficiary): { nextAge: number; from: number; to: number; kind: 'starts_base' | 'bracket' } | null {
    const age = Math.max(0, Math.floor(person.age));
    if (person.role === 'carga' && age === 1) {
        return { nextAge: 2, from: 0, to: tfuFactor({ age: 2, role: 'carga' }), kind: 'starts_base' };
    }
    const next = TFU_BRACKETS.find(bracket => bracket.from > age);
    if (!next || next.from !== age + 1) return null;
    const from = tfuFactor({ age, role: person.role });
    const to = tfuFactor({ age: next.from, role: person.role });
    return to === from ? null : { nextAge: next.from, from, to, kind: 'bracket' };
}

function ageNotice(
    person: HealthBeneficiary,
    change: { nextAge: number; from: number; to: number; kind: 'starts_base' | 'bracket' },
    another: boolean,
    plan: HealthPlan | null,
    ufValue: number,
    index: number,
): HealthNotice {
    const who = person.role === 'cotizante' ? 'tu' : another ? 'de otra carga' : 'de una carga';
    const factor = `de ${factorLabel(change.from)} a ${factorLabel(change.to)}`;
    const impact = priceImpact(plan, change.to - change.from, ufValue);
    if (change.kind === 'starts_base') {
        return {
            id: `age:${index}`,
            kind: 'age_factor',
            title: another ? 'Al cumplir 2 años, otra carga empieza a pagar el precio base' : 'Al cumplir 2 años se empieza a cobrar el precio base',
            topicId: 'precio_plan',
            body: `Hasta los 2 años ${another ? 'otra carga' : 'esta carga'} solo paga la prima GES. Al cumplirlos entra el precio base, con factor ${factorLabel(change.to)}. ${impactSentence(plan, impact)} No tenemos el mes de nacimiento.`,
        };
    }
    const subject = person.role === 'cotizante'
        ? `Tu factor de la Tabla Única pasa ${factor} el día en que cumples ${change.nextAge} años.`
        : `El factor ${who} que hoy tiene ${person.age} ${person.age === 1 ? 'año' : 'años'} pasa ${factor} el día en que cumple ${change.nextAge}.`;
    return {
        id: `age:${index}`,
        kind: 'age_factor',
        title: person.role === 'cotizante'
            ? `Al cumplir ${change.nextAge} años cambia tu factor`
            : `Al cumplir ${change.nextAge} años cambia el factor ${who}`,
        topicId: 'tabla_factores',
        body: `${subject} ${impactSentence(plan, impact)} No tenemos el mes de nacimiento.`,
    };
}

function impactSentence(plan: HealthPlan | null, impact: string | null): string {
    if (plan?.priceUnit === '7%') return 'Un plan cotizado al 7% no cambia de precio por el factor: sigue siendo el 7% legal.';
    if (impact) return `En el precio base de este plan, la estimación sube ${impact}. La prima GES no cambia con la edad, y la carta de adecuación es un alza distinta.`;
    return 'Sin el plan identificado no calculamos ese cambio en pesos: depende del precio base de tu contrato.';
}

function priceImpact(plan: HealthPlan | null, deltaFactor: number, ufValue: number): string | null {
    if (!plan || plan.priceUnit === '7%' || plan.priceUnit === 'Otra' || !(ufValue > 0) || !(deltaFactor > 0)) return null;
    const deltaUf = plan.priceUnit === 'UF' ? plan.basePrice * deltaFactor : (plan.basePrice * deltaFactor) / ufValue;
    const deltaClp = Math.round(plan.priceUnit === 'Pesos' ? plan.basePrice * deltaFactor : deltaUf * ufValue);
    if (!(deltaClp > 0) || !Number.isFinite(deltaUf)) return null;
    const pesos = `$${deltaClp.toLocaleString('es-CL')}`;
    if (plan.priceUnit === 'Pesos') return `cerca de ${pesos} al mes`;
    const uf = deltaUf.toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `cerca de ${uf} UF (unos ${pesos} al mes)`;
}

function factorLabel(value: number): string {
    return value.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function adequacyNotice(plan: HealthPlan | null, todayYearMonth: string): HealthNotice | null {
    const period = plan?.lastAdjustment;
    if (!period || !/^\d{6}$/.test(period)) return null;
    const month = Number(period.slice(4, 6));
    const year = Number(period.slice(0, 4));
    if (month < 1 || month > 12 || !/^\d{4}-\d{2}$/.test(todayYearMonth)) return null;
    const elapsed = (Number(todayYearMonth.slice(0, 4)) - year) * 12 + (Number(todayYearMonth.slice(5, 7)) - month);
    if (elapsed < ADEQUACY_NOTICE_AFTER_MONTHS) return null;
    const cap = (ADEQUACY_CAP_RATE_2026 * 100).toLocaleString('es-CL', { maximumFractionDigits: 1 });
    return {
        id: 'adequacy',
        kind: 'adequacy',
        title: 'Revisa si se acerca tu carta de adecuación',
        topicId: 'adecuacion',
        body: `La ficha de «${plan?.name ?? 'tu plan'}» informa la última adecuación en ${MONTHS[month - 1]} de ${year}, hace ${elapsed} meses. `
            + 'La carta sigue el aniversario de tu contrato, no esa fecha del catálogo. Cuando llegue, tienes plazo para aceptar, pedir otro plan o desafiliarte; si no respondes, se entiende aceptada. '
            + `En 2026 el tope general del precio base es ${cap} %, y tu isapre puede tener uno menor.`,
    };
}

function betterPlanNotice(input: HealthNoticeInput): HealthNotice | null {
    const current = input.current;
    if (!current) return null;
    const reference = current.monthlyClp;
    if (!(reference > 0)) return null;
    const threshold = Math.max(CLEAR_SAVING_CLP, Math.round(reference * CLEAR_SAVING_RATE));
    const match = input.candidates
        .filter(quote => quote.plan.isapreCode !== current.plan.isapreCode || quote.plan.code !== current.plan.code)
        .filter(quote => hasComparableCoverage(quote, current, input.usage))
        .map(quote => ({ quote, saving: reference - quote.monthlyClp }))
        .filter(item => item.saving >= threshold)
        .sort((a, b) => b.saving - a.saving || a.quote.monthlyClp - b.quote.monthlyClp)[0];
    if (!match) return null;
    const quote = match.quote;
    const saving = `$${Math.round(match.saving).toLocaleString('es-CL')}`;
    const against = current.reasons.includes('Precio informado por ti.') || input.reportedClp !== null
        ? 'respecto del monto mensual que ingresaste'
        : 'respecto de la estimación de tu plan';
    const clinic = input.clinicScoped ? ' Tiene ficha revisada para la sede que elegiste: abre el detalle para ver qué prestación está documentada.' : '';
    return {
        id: `better:${quote.plan.isapreCode}:${quote.plan.code}`,
        kind: 'better_plan',
        title: 'Hay un plan más barato con porcentajes parecidos',
        body: `${quote.plan.isapreName} «${quote.plan.name}» (código ${quote.plan.code}) queda cerca de ${saving} menos al mes ${against}. `
            + 'Los porcentajes publicados que marcaste no bajan más de 2 puntos, en la misma modalidad y el mismo corte. '
            + `Eso no confirma la misma red, los mismos topes ni los mismos copagos.${clinic}`,
    };
}
