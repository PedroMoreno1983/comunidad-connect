import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HealthNotices } from '@/components/health/HealthNotices';
import { quotePlan } from '@/lib/health/pricing';
import { healthHouseholdNotices } from '@/lib/health/notices';
import { ADEQUACY_CAP_RATE_2026 } from '@/lib/health/rules';
import { HEALTH_TOPICS } from '@/lib/health/knowledge';
import type { HealthAdvisorInput, HealthPlan, HealthPlanQuote } from '@/lib/types';

const UF = 40_000;

function plan(overrides: Partial<HealthPlan> = {}): HealthPlan {
    return {
        isapreCode: 80, isapreName: 'Vida Tres', code: 'P1', name: 'PLAN UNO', selling: true, careMode: 'preferente',
        regions: [13], priceUnit: 'UF', basePrice: 1.5, ambulatoryPct: 70, hospitalPct: 80, annualCapUf: 5000,
        restrictsBirth: false, restrictedServices: [], coverage: null, lastAdjustment: null, members: 10, period: '202609',
        ...overrides,
    };
}

function profile(age = 34, extra: HealthAdvisorInput['beneficiaries'] = []): HealthAdvisorInput {
    return {
        beneficiaries: [{ age, role: 'cotizante' }, ...extra],
        taxableIncome: 1_500_000,
        region: 13,
        usage: { consultas: 2, examenes: 2, hospitalizacion: 1 },
    };
}

function quoted(source: HealthPlan, input: HealthAdvisorInput): HealthPlanQuote {
    return quotePlan(source, input, UF, 100_000);
}

const base = {
    onIsapre: true,
    ufValue: UF,
    candidates: [] as HealthPlanQuote[],
    current: null,
    reportedClp: null,
    todayYearMonth: '2026-12',
};

describe('avisos en la pantalla', () => {
    it('lista cada aviso con su ancla y no muestra la sección si no hay ninguno', () => {
        expect(renderToStaticMarkup(createElement(HealthNotices, { notices: [] }))).toBe('');
        const html = renderToStaticMarkup(createElement(HealthNotices, { notices: [
            { id: 'age:0', kind: 'age_factor', title: 'Al cumplir 35 años cambia tu factor', body: 'Tu factor pasa.', topicId: 'tabla_factores' },
            { id: 'better:80:BAJO', kind: 'better_plan', title: 'Hay un plan más barato con porcentajes parecidos', body: 'Queda más barato.' },
        ] }));
        expect(html).toContain('Avisos para tu hogar');
        expect(html).toContain('href="#tema-tabla_factores"');
        expect(html).toContain('href="#health-comparison-title"');
        expect(html).toContain('Al cumplir 35 años cambia tu factor');
    });
});

describe('avisos de tramo de edad', () => {
    it('avisa el alza del precio base cuando el próximo cumpleaños cambia el factor', () => {
        const currentPlan = plan();
        const notices = healthHouseholdNotices({ ...base, plan: currentPlan, beneficiaries: profile(34).beneficiaries, usage: profile().usage });
        const notice = notices.find(item => item.kind === 'age_factor');
        expect(notice?.title).toBe('Al cumplir 35 años cambia tu factor');
        expect(notice?.body).toContain('de 1,0 a 1,3');
        expect(notice?.body).toContain('0,45 UF');
        expect(notice?.body).toContain(`$${Math.round(0.45 * UF).toLocaleString('es-CL')}`);
        expect(notice?.body).toContain('No tenemos el mes de nacimiento');
        expect(notice?.topicId).toBe('tabla_factores');
    });

    it('no avisa si el cumpleaños siguiente sigue en el mismo tramo, ni a quien ya está en el último', () => {
        expect(healthHouseholdNotices({ ...base, plan: plan(), beneficiaries: profile(33).beneficiaries }).some(item => item.kind === 'age_factor')).toBe(false);
        expect(healthHouseholdNotices({ ...base, plan: plan(), beneficiaries: profile(65).beneficiaries }).some(item => item.kind === 'age_factor')).toBe(false);
    });

    it('avisa cuando una carga de 1 año empieza a pagar precio base, y no antes', () => {
        const child = healthHouseholdNotices({
            ...base, plan: plan(), beneficiaries: profile(34, [{ age: 1, role: 'carga' }]).beneficiaries,
        }).find(item => item.id === 'age:1');
        expect(child?.title).toContain('precio base');
        expect(child?.body).toContain('factor 0,6');
        expect(child?.topicId).toBe('precio_plan');
        expect(healthHouseholdNotices({
            ...base, plan: plan(), beneficiaries: profile(40, [{ age: 0, role: 'carga' }]).beneficiaries,
        }).some(item => item.kind === 'age_factor')).toBe(false);
    });

    it('distingue dos cargas de la misma edad', () => {
        const notices = healthHouseholdNotices({
            ...base, plan: plan(),
            beneficiaries: profile(40, [{ age: 19, role: 'carga' }, { age: 19, role: 'carga' }]).beneficiaries,
        }).filter(item => item.kind === 'age_factor');
        expect(notices.map(item => item.title)).toEqual([
            'Al cumplir 20 años cambia el factor de una carga',
            'Al cumplir 20 años cambia el factor de otra carga',
        ]);
    });

    it('un plan al 7% no inventa un alza en pesos, y en Fonasa no usa la tabla', () => {
        const seven = healthHouseholdNotices({
            ...base, plan: plan({ priceUnit: '7%' }), beneficiaries: profile(34).beneficiaries,
        }).find(item => item.kind === 'age_factor');
        expect(seven?.body).toContain('sigue siendo el 7% legal');
        expect(seven?.body).not.toContain('UF');
        const fonasa = healthHouseholdNotices({
            ...base, onIsapre: false, plan: plan(), beneficiaries: profile(34).beneficiaries,
        });
        expect(fonasa.some(item => item.kind === 'age_factor')).toBe(false);
    });
});

describe('aviso de adecuación', () => {
    it('solo aparece cuando la ficha lleva al menos 11 meses sin una adecuación nueva', () => {
        const old = healthHouseholdNotices({
            ...base, plan: plan({ lastAdjustment: '202509' }), beneficiaries: profile(40).beneficiaries,
        }).find(item => item.kind === 'adequacy');
        expect(old?.body).toContain('septiembre de 2025, hace 15 meses');
        expect(old?.body).toContain('aniversario de tu contrato');
        expect(old?.topicId).toBe('adecuacion');
        const recent = healthHouseholdNotices({
            ...base, plan: plan({ lastAdjustment: '202606' }), beneficiaries: profile(40).beneficiaries,
        });
        expect(recent.some(item => item.kind === 'adequacy')).toBe(false);
        expect(healthHouseholdNotices({
            ...base, plan: plan({ lastAdjustment: '202613' }), beneficiaries: profile(40).beneficiaries,
        }).some(item => item.kind === 'adequacy')).toBe(false);
    });

    it('el tope que cita es el mismo de la explicación', () => {
        const label = (ADEQUACY_CAP_RATE_2026 * 100).toLocaleString('es-CL', { maximumFractionDigits: 1 });
        expect(HEALTH_TOPICS.find(topic => topic.id === 'adecuacion')?.body).toContain(`${label}%`);
    });
});

describe('plan más barato con porcentajes parecidos', () => {
    it('lo muestra cuando el ahorro es claro y los porcentajes no bajan', () => {
        const input = profile(40);
        const current = quoted(plan({ basePrice: 4, code: 'CARO' }), input);
        const cheap = quoted(plan({ basePrice: 3, code: 'BAJO', name: 'PLAN BAJO' }), input);
        const notice = healthHouseholdNotices({
            ...base, plan: current.plan, beneficiaries: input.beneficiaries, usage: input.usage, current, candidates: [current, cheap],
        }).find(item => item.kind === 'better_plan');
        expect(notice?.body).toContain('PLAN BAJO');
        expect(notice?.body).toContain('código BAJO');
        expect(notice?.body).toContain('estimación de tu plan');
        expect(notice?.body).toContain('no confirma la misma red');
    });

    it('no lo muestra si el ahorro es chico, cambia la modalidad o bajan los porcentajes', () => {
        const input = profile(40);
        const current = quoted(plan({ basePrice: 4, code: 'CARO' }), input);
        const small = quoted(plan({ basePrice: 3.9, code: 'CASI' }), input);
        const closed = quoted(plan({ basePrice: 2, code: 'CERRADO', careMode: 'cerrado' }), input);
        const lower = quoted(plan({ basePrice: 2, code: 'MENOS', ambulatoryPct: 67 }), input);
        const notices = healthHouseholdNotices({
            ...base, plan: current.plan, beneficiaries: input.beneficiaries, usage: input.usage,
            current, candidates: [small, closed, lower],
        });
        expect(notices.some(item => item.kind === 'better_plan')).toBe(false);
    });

    it('usa el monto ingresado como referencia y, con sede elegida, lo dice', () => {
        const input = profile(40);
        const current = { ...quoted(plan({ basePrice: 4, code: 'CARO' }), input), monthlyClp: 250_000, reasons: ['Precio informado por ti.'] };
        const cheap = quoted(plan({ basePrice: 3, code: 'BAJO', name: 'PLAN BAJO' }), input);
        const notice = healthHouseholdNotices({
            ...base, plan: current.plan, beneficiaries: input.beneficiaries, usage: input.usage,
            current, reportedClp: 250_000, candidates: [cheap], clinicScoped: true,
        }).find(item => item.kind === 'better_plan');
        expect(notice?.body).toContain('monto mensual que ingresaste');
        expect(notice?.body).toContain('ficha revisada para la sede');
    });
});
