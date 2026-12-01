/**
 * Asesor de salud (01-12-2026): reglas legales, precio de un plan, Fonasa,
 * lectura de los archivos de la Superintendencia y elección de alternativas.
 */
import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import {
    coverageScore, eligiblePlans, familyFactor, fonasaInsuranceScenarios, fonasaTramo, legalContributionClp, pickAlternatives,
    planMonthlyUf, quotePlan, tfuFactor,
} from '@/lib/health/pricing';
import { ISAPRES, isapreCodeFromName } from '@/lib/health/rules';
import {
    addCoverageLine, candidatePeriods, coverageGroup, parsePlanLine, regionsFromMask, summarizeCoverage, zipEntryStart,
} from '@/lib/health/superintendencia';
import { findHealthTopics } from '@/lib/health/knowledge';
import type { HealthAdvisorInput, HealthPlan } from '@/lib/types';

const UF = 40_000;

function plan(overrides: Partial<HealthPlan> = {}): HealthPlan {
    return {
        isapreCode: 80, isapreName: 'Vida Tres', code: 'P1', name: 'PLAN UNO', selling: true, careMode: 'preferente',
        regions: [13], priceUnit: 'UF', basePrice: 1.5, ambulatoryPct: 70, hospitalPct: 80, annualCapUf: 5000,
        restrictsBirth: false, restrictedServices: [], coverage: null, lastAdjustment: null, members: 10, period: '202609',
        ...overrides,
    };
}

describe('Tabla de Factores Única (Circular IF/N° 343)', () => {
    it('usa los factores oficiales de cotizante y carga por tramo', () => {
        expect(tfuFactor({ age: 19, role: 'cotizante' })).toBe(0.6);
        expect(tfuFactor({ age: 20, role: 'cotizante' })).toBe(0.9);
        expect(tfuFactor({ age: 38, role: 'cotizante' })).toBe(1.3);
        expect(tfuFactor({ age: 64, role: 'cotizante' })).toBe(2.0);
        expect(tfuFactor({ age: 70, role: 'cotizante' })).toBe(2.4);
        expect(tfuFactor({ age: 30, role: 'carga' })).toBe(0.7);
        expect(tfuFactor({ age: 50, role: 'carga' })).toBe(1.0);
        expect(tfuFactor({ age: 66, role: 'carga' })).toBe(2.2);
        expect(familyFactor([{ age: 38, role: 'cotizante' }, { age: 36, role: 'carga' }, { age: 8, role: 'carga' }])).toBe(2.8);
    });
});

describe('precio de un plan', () => {
    it('precio base × factores + GES por beneficiario de la isapre', () => {
        const family = [{ age: 38, role: 'cotizante' as const }, { age: 8, role: 'carga' as const }];
        // 1,5 × (1,3 + 0,6) + 2 × 0,712 (GES Vida Tres)
        expect(planMonthlyUf(plan(), family, UF, 2_000_000)).toEqual({ totalUf: 4.274, gesUf: 1.424 });
    });

    it('un plan al 7% cuesta el 7% y uno en pesos se pasa a UF', () => {
        expect(planMonthlyUf(plan({ priceUnit: '7%' }), [{ age: 30, role: 'cotizante' }], UF, 1_000_000).totalUf).toBe(1.75);
        expect(planMonthlyUf(plan({ priceUnit: 'Pesos', basePrice: 40_000 }), [{ age: 30, role: 'cotizante' }], UF, 1).totalUf).toBe(1.712);
    });

    it('el 7% legal respeta el tope imponible de 90 UF', () => {
        expect(legalContributionClp(1_000_000, UF)).toBe(70_000);
        expect(legalContributionClp(10_000_000, UF)).toBe(Math.round(90 * UF * 0.07));
    });

    it('las primas GES son las verificadas para 2026', () => {
        expect(ISAPRES.find(item => item.code === 67)?.gesUf).toBe(1.036);
        expect(ISAPRES.find(item => item.code === 81)?.gesUf).toBe(0.854);
    });
});

describe('Fonasa', () => {
    it('clasifica el tramo por renta y baja un tramo con 3 o más cargas', () => {
        expect(fonasaTramo(0, 0)).toBe('A');
        expect(fonasaTramo(553_553, 0)).toBe('B');
        expect(fonasaTramo(700_000, 0)).toBe('C');
        expect(fonasaTramo(700_000, 3)).toBe('B');
        expect(fonasaTramo(1_500_000, 2)).toBe('D');
        expect(fonasaTramo(1_500_000, 3)).toBe('C');
    });

    it('con seguro: usa la prima cotizada, si no el rango de mercado por edad', () => {
        const base: HealthAdvisorInput = { beneficiaries: [{ age: 40, role: 'cotizante' }, { age: 6, role: 'carga' }], taxableIncome: 1_000_000, region: 13 };
        const [complementary, catastrophic] = fonasaInsuranceScenarios(base, UF);
        expect(complementary.quoted).toBe(false);
        expect(complementary.premiumUf).toEqual([1.38, 3.15]);
        expect(complementary.totalClp[0]).toBe(125_200);
        expect(catastrophic.kind).toBe('catastrofico');
        const quoted = fonasaInsuranceScenarios({ ...base, supplementaryPremiumUf: 1.2 }, UF)[0];
        expect(quoted).toMatchObject({ quoted: true, premiumUf: [1.2, 1.2], totalClp: [118_000, 118_000] });
    });
});

describe('archivos de la Superintendencia', () => {
    const line = '202609|78|CBMXQ03D25|CAMPUS BUPA MAX QUINTA 300 D25|Z|202512|Sin grupo objetivo específico|Sin grupo|Si Comer.|NNNNSNNNNNNNSNNN|Individual|Plan Cerrado|Cobertura general para parto u honorarios médicos|345|UF|1.35|T|0|Sin adecuación|0.00|No se aplica|0.00|0|1.35|ISAPRE CRUZ BLANCA -30|Pesos|80|60|No tiene copago fijo|UF|1500.00|7|0| | | | | |';

    it('lee una línea del archivo de planes según el diccionario oficial', () => {
        expect(parsePlanLine(line)).toMatchObject({
            isapre_code: 78, plan_code: 'CBMXQ03D25', selling: true, care_mode: 'cerrado', regions: [5, 13], price_unit: 'UF',
            base_price: 1.35, ambulatory_pct: 80, hospital_pct: 60, annual_cap_uf: 1500, restricts_birth: false,
            restricted_services: ['cirugía bariátrica', 'cirugía refractiva', 'otras prestaciones'], last_adjustment: null, members: 7,
        });
    });

    it('descarta planes grupales y planes sin venta ni afiliados', () => {
        expect(parsePlanLine(line.replace('|Individual|', '|Grupal|'))).toBeNull();
        expect(parsePlanLine(line.replace('Si Comer.', 'No Comer.').replace('|1500.00|7|0|', '|1500.00|0|0|'))).toBeNull();
    });

    it('agrupa coberturas por capítulo del arancel y saca la mediana', () => {
        expect(coverageGroup('0101001')).toBe('consultas');
        expect(coverageGroup('1801001')).toBe('cirugia');
        expect(coverageGroup('2501001')).toBeNull();
        const acc = new Map();
        const keep = new Set(['78|P1']);
        addCoverageLine(acc, '78|202609|P1|70|Con Tope|0|0|1|90|Con Tope|0|0|1|0101001|0|0|', keep);
        addCoverageLine(acc, '78|202609|P1|80|Con Tope|0|0|1|90|Con Tope|0|0|1|0101002|0|0|', keep);
        addCoverageLine(acc, '78|202609|P1|60|Con Tope|0|0|1|85|Con Tope|0|0|1|0202001|0|0|', keep);
        addCoverageLine(acc, '78|202609|OTRO|10|Con Tope|0|0|1|10|Con Tope|0|0|1|0101001|0|0|', keep);
        expect(summarizeCoverage(acc.get('78|P1'))).toEqual({ consultas: 75, laboratorio: null, imagenes: null, hospitalizacion: 85, cirugia: null });
    });

    it('regiones, períodos y ZIP', () => {
        expect(regionsFromMask('SNNNNNNNNNNNSNNS')).toEqual([1, 13, 16]);
        expect(candidatePeriods(new Date('2026-12-01T12:00:00Z'), 3)).toEqual(['202611', '202610', '202609']);
        const data = deflateRawSync(Buffer.from('a|b\nc|d\n'));
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(8, 8);
        header.writeUInt16LE(5, 26);
        const zip = Buffer.concat([header, Buffer.from('x.txt'), data]);
        expect(zipEntryStart(zip)).toEqual({ method: 8, offset: 35 });
        expect(() => zipEntryStart(Buffer.from('no es zip, no es zip, no es zip'))).toThrow('no es un ZIP');
    });
});

describe('alternativas', () => {
    const input: HealthAdvisorInput = { beneficiaries: [{ age: 40, role: 'cotizante' }], taxableIncome: 2_000_000, region: 13 };
    const legal = legalContributionClp(input.taxableIncome, UF);

    it('filtra por región, venta, red preferida, parto e isapres abiertas', () => {
        const plans = [
            plan({ code: 'A' }), plan({ code: 'B', regions: [5] }), plan({ code: 'C', selling: false }),
            plan({ code: 'D', restrictsBirth: true }), plan({ code: 'E', isapreCode: 63 }), plan({ code: 'F', name: 'PLAN CLINICA ALEMANA' }),
        ];
        expect(eligiblePlans(plans, input).map(item => item.code)).toEqual(['A', 'D', 'F']);
        expect(eligiblePlans(plans, { ...input, needsBirthCoverage: true, preferredNetwork: 'alemana' }).map(item => item.code)).toEqual(['F']);
    });

    it('propone ahorro con cobertura parecida, sin repetir el plan actual', () => {
        const current = quotePlan(plan({ code: 'ACTUAL', basePrice: 2.5 }), input, UF, legal);
        const quotes = [
            quotePlan(plan({ code: 'ACTUAL', basePrice: 2.5 }), input, UF, legal),
            quotePlan(plan({ code: 'BARATO', basePrice: 1.8 }), input, UF, legal),
            quotePlan(plan({ code: 'PEOR', basePrice: 1.0, ambulatoryPct: 40, hospitalPct: 50 }), input, UF, legal),
            quotePlan(plan({ code: 'MEJOR', basePrice: 2.7, ambulatoryPct: 90, hospitalPct: 100 }), input, UF, legal),
        ];
        const picked = pickAlternatives(quotes, current, legal, UF);
        expect(picked[0].plan.code).toBe('BARATO');
        expect(picked[0].reasons[0]).toContain('menos al mes');
        expect(picked.some(item => item.plan.code === 'ACTUAL')).toBe(false);
        expect(picked.some(item => item.plan.code === 'MEJOR')).toBe(true);
    });

    it('el ahorro no ofrece un plan más cerrado que el actual', () => {
        const current = quotePlan(plan({ code: 'ACTUAL', basePrice: 2.5, careMode: 'preferente' }), input, UF, legal);
        const quotes = [
            quotePlan(plan({ code: 'CERRADO', basePrice: 1.2, careMode: 'cerrado' }), input, UF, legal),
            quotePlan(plan({ code: 'PREFERENTE', basePrice: 1.9, careMode: 'preferente' }), input, UF, legal),
        ];
        const [saving] = pickAlternatives(quotes, current, legal, UF);
        expect(saving.plan.code).toBe('PREFERENTE');
        expect(saving.reasons[0]).toContain('menos al mes');
    });

    it('la cobertura pondera según el uso de la familia', () => {
        const coverage = { consultas: 50, laboratorio: 50, imagenes: 50, hospitalizacion: 100, cirugia: 100 };
        expect(coverageScore(plan({ coverage }), { consultas: 3, examenes: 0, hospitalizacion: 0 })).toBe(50);
        expect(coverageScore(plan({ coverage }), { consultas: 0, examenes: 0, hospitalizacion: 3 })).toBe(100);
    });
});

describe('conocimiento y nombres', () => {
    it('reconoce la isapre por su nombre', () => {
        expect(isapreCodeFromName('Isapre Cruz Blanca S.A.')).toBe(78);
        expect(isapreCodeFromName('banmedica')).toBe(99);
        expect(isapreCodeFromName('x')).toBeUndefined();
    });

    it('responde sobre personas sin parentesco y seguros', () => {
        expect(findHealthTopics('dos mamás solteras sin parentesco en un plan').map(topic => topic.id)).toContain('grupos_sin_parentesco');
        expect(findHealthTopics('seguro complementario fonasa')[0].id).toBe('seguro_complementario');
    });
});
