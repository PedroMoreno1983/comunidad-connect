import { describe, expect, it, vi } from 'vitest';
import { validateClinicImport, type ClinicImportData } from '@/lib/health/clinicEvidence/validateImport';
import { HEALTH_CURATED_CLINIC_EVIDENCE } from '@/lib/health/clinicCoverage';

const hash = 'd'.repeat(64);
const plans = [
    { isapre_code: 107, plan_code: 'P-1', period: '202609', care_mode: 'preferente', selling: true, name: 'Plan de prueba' },
];
const empty = { branches: {}, evidence: [] };
const document = {
    isapreCode: 107, planCode: 'P-1', careMode: 'preferente', file: 'plan.pdf',
    sourceUrl: 'https://www.consalud.cl/archivos/plan.pdf', sha256: hash, reviewedOn: '2026-10-01',
    exactSiteReviewed: true,
    sites: [{ clinicId: 'sede-temuco-san-antonio', siteText: 'Clínica San Antonio Temuco', page: 2, hospitalPct: 90, outpatientPct: null, hospitalOnly: true }],
};
const manifest = { version: 1, catalogPeriod: '202609', branches: { 'sede-temuco-san-antonio': 'Clínica San Antonio · Temuco' }, documents: [document] };
const pdf = () => ({ sha256: hash, pages: ['Contrato plan P-1', 'Clínica San Antonio   Temuco'] });
const run = (input: unknown, existing: ClinicImportData = empty) => validateClinicImport(input, plans, '202609', existing, HEALTH_CURATED_CLINIC_EVIDENCE, pdf);

describe('lotes de fichas contractuales', () => {
    it('agrega una nueva sede exacta y preserva la diferencia entre ambulatoria no verificada y hospitalización', () => {
        const result = run(manifest);
        expect(result).toMatchObject({ added: 1, unchanged: 0, data: { branches: manifest.branches, evidence: [{
            planCode: 'P-1', planName: 'Plan de prueba', clinicId: 'sede-temuco-san-antonio', catalogPeriod: '202609',
            hospitalAndMajorOutpatientPct: 90, outpatientPct: null, hospitalOnly: true,
            sourceUrl: 'https://www.consalud.cl/archivos/plan.pdf#page=2', sourceSha256: hash,
        }] } });
        expect(run(manifest, result.data)).toMatchObject({ added: 0, unchanged: 1, data: result.data });
    });

    it.each([
        ['isapreCode', 99, /plan único/], ['careMode', 'cerrado', /plan único/],
        ['planCode', 'P-10', /plan único/], ['exactSiteReviewed', false, /confirmación de revisión/],
        ['sha256', 'a'.repeat(64), /no coincide/], ['sourceUrl', 'https://consalud.cl.example.org/p.pdf', /URL.*oficial/],
        ['sourceUrl', 'https://user@consalud.cl/p.pdf', /URL.*oficial/], ['file', '../plan.pdf', /nombre local/],
        ['reviewedOn', '2026-09-31', /Fecha de revisión/],
    ])('rechaza un documento con %s = %s', (key, value, error) => {
        expect(() => run({ ...manifest, documents: [{ ...document, [key]: value }] })).toThrow(error as RegExp);
    });

    it('rechaza otro corte y no acepta código por prefijo dentro del original', () => {
        expect(() => run({ ...manifest, catalogPeriod: '202610' })).toThrow(/Corte/);
        expect(() => validateClinicImport(manifest, plans, '202609', empty, [], () => ({ ...pdf(), pages: ['Plan P-100', ...pdf().pages.slice(1)] }))).toThrow(/código exacto/);
    });

    it.each([
        [{ clinicId: 'sede-temuco-norte' }, /Sede desconocida/],
        [{ page: 1 }, /texto literal/],
        [{ page: 3 }, /fuera de rango/],
        [{ hospitalPct: 105 }, /porcentaje/],
        [{ hospitalPct: 0 }, /porcentaje/],
        [{ hospitalPct: null, hospitalOnly: false }, /Sin porcentajes/],
    ])('detiene todo el lote si hay una lectura sin respaldo: %o', (partial, error) => {
        expect(() => run({ ...manifest, documents: [{ ...document, sites: [document.sites[0], { ...document.sites[0], ...partial }] }] })).toThrow(error);
    });

    it('accepts limited hospital rates only if the general rate is unknown and the scope is documented', () => {
        const site = { ...document.sites[0], hospitalPct: null as number | null, hospitalOnly: false, hospitalPartialPct: 70, conditions: ['Día cama de la ficha'] };
        const lot = (fields: Partial<typeof site> = {}) => ({ ...manifest, documents: [{ ...document, sites: [{ ...site, ...fields }] }] });
        expect(run(lot()).data.evidence[0]).toMatchObject({ hospitalAndMajorOutpatientPct: null, hospitalPartialPct: 70 });
        expect(() => run(lot({ conditions: [] }))).toThrow(/requiere una nota/);
        expect(() => run(lot({ hospitalPct: 75 }))).toThrow(/no puede ser general/);
    });

    it('no sobreescribe un cruce publicado ni acepta duplicados del lote', () => {
        const prior = run(manifest).data;
        const changed = { ...document, sites: [{ ...document.sites[0], hospitalPct: 80 }] };
        expect(() => run({ ...manifest, documents: [changed] }, prior)).toThrow(/publicado con datos distintos/);
        expect(() => run({ ...manifest, documents: [document, document] })).toThrow(/duplicado/);
        expect(prior.evidence[0].hospitalAndMajorOutpatientPct).toBe(90);
    });

    it('no abre un PDF cuando el índice no coincide con un plan comercializado único', () => {
        const loader = vi.fn(pdf);
        expect(() => validateClinicImport(manifest, [...plans, ...plans], '202609', empty, [], loader)).toThrow(/plan único/);
        expect(loader).not.toHaveBeenCalled();
    });
});
