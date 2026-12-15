import { describe, expect, it } from 'vitest';
import { HEALTH_CLINIC_EVIDENCE_STATS, HEALTH_VERIFIED_CLINICS, healthClinicEvidenceFor, healthClinicLabel, matchHealthClinicCoverage, readHealthClinicSelection } from '@/lib/health/clinicCoverage';

const focus = { code: '13-FCL3307-26', isapreCode: 107, period: '202609', careMode: 'preferente' as const };

describe('clinic evidence matching', () => {
    it('matches exact clinic, insurer, plan, period and network', () => {
        expect(matchHealthClinicCoverage('bupa-santiago', focus)).toMatchObject({
            hospitalAndMajorOutpatientPct: 90, outpatientPct: 70, sourcePage: 2, reviewedOn: '2026-12-03',
            sourceUrl: 'https://publicaproductos.consalud.cl/PKG_PLN_PLANES/Full/13-FCL3307-26#page=2',
        });
        expect(matchHealthClinicCoverage('indisa-providencia', focus)).toMatchObject({ hospitalAndMajorOutpatientPct: 80, outpatientPct: 70 });
    });

    it('shows separate results across plans for the same clinic', () => {
        const entries = healthClinicEvidenceFor('redsalud-santiago').filter(row => row.isapreCode === 107);
        expect(entries.map(item => [item.planCode, item.hospitalAndMajorOutpatientPct, item.outpatientPct])).toEqual([
            ['13-FCL3307-26', 90, 70], ['13-LF147-26', 100, 70], ['13-LF187-26', 100, 80],
            ['13-FCL177-26', 70, 70], ['13-FCL267-26', 100, 80], ['13-SF127-26', 100, 70], ['13-SF267-26', 100, 80], ['13-EFN47-26', 70, 50],
        ]);
    });

    it('distingue el corte exacto de la última ficha por sede sin duplicar planes', () => {
        const plan = {...focus, code:'13-LF147-26'};
        expect(matchHealthClinicCoverage('davila',plan)).toBeNull();
        expect(matchHealthClinicCoverage('davila',{...plan,period:'202610'})).toMatchObject({sourcePage:4, outpatientPct:70});
        expect(matchHealthClinicCoverage('davila',{...plan,period:'202611'})).toBeNull();
        expect(matchHealthClinicCoverage('bupa-santiago',plan)?.catalogPeriod).toBe('202609');
        const rows = healthClinicEvidenceFor('bupa-santiago').filter(r=>r.planCode===plan.code);
        expect(rows.map(r=>r.catalogPeriod)).toEqual(['202610']);
        expect(matchHealthClinicCoverage('sede-arica-san-jose',{...plan,code:'13-EFN47-26',period:'202610'}))
            .toMatchObject({hospitalAndMajorOutpatientPct:null,hospitalPartialPct:70});
    });

    it('does not extrapolate to similar plan codes, other isapres, later periods, or other networks', () => {
        expect(matchHealthClinicCoverage('bupa-santiago', { ...focus, code: '13-FCL3307-27' })).toBeNull();
        expect(matchHealthClinicCoverage('bupa-santiago', { ...focus, isapreCode: 78 })).toBeNull();
        expect(matchHealthClinicCoverage('bupa-santiago', { ...focus, period: '202610' })).toBeNull();
        expect(matchHealthClinicCoverage('bupa-santiago', { ...focus, careMode: 'libre_eleccion' })).toBeNull();
    });

    it('does not infer a clinic by similar name or assume an unidentified plan or Fonasa is covered', () => {
        expect(readHealthClinicSelection('Clínica Bupa Santiago')).toBe('');
        expect(readHealthClinicSelection('other')).toBe('other');
        expect(healthClinicLabel('bupa-santiago')).toEqual('Clínica Bupa Santiago');
        expect(matchHealthClinicCoverage('bupa-santiago', null)).toBeNull();
        expect(matchHealthClinicCoverage('other', focus)).toBeNull();
        expect(healthClinicEvidenceFor('other')).toEqual([]);
    });

    it('keeps separately documented branches and does not reuse a missing branch', () => {
        const focus170 = { ...focus, code: '13-FCL177-26' };
        expect(matchHealthClinicCoverage('redsalud-providencia', focus170)).toMatchObject({ hospitalAndMajorOutpatientPct: 70, outpatientPct: 70 });
        expect(matchHealthClinicCoverage('redsalud-vitacura', focus170)).toMatchObject({ hospitalAndMajorOutpatientPct: 60, outpatientPct: 60 });
        expect(matchHealthClinicCoverage('indisa-maipu', focus)).toBeNull();
    });

    it('computes counts from sourced tuples, without duplicate identities or rates outside a percentage', () => {
        const all = HEALTH_VERIFIED_CLINICS.flatMap(site => healthClinicEvidenceFor(site.id));
        const keys = all.map(row => JSON.stringify([row.clinicId, row.isapreCode, row.planCode, row.catalogPeriod, row.careMode]));
        expect(new Set(keys).size).toBe(all.length);
        expect(all.every(row => [row.hospitalAndMajorOutpatientPct, row.outpatientPct].every(pct => pct === null || (pct >= 0 && pct <= 100)))).toBe(true);
        expect(HEALTH_CLINIC_EVIDENCE_STATS.plans).toBeGreaterThanOrEqual(7);
        expect(HEALTH_CLINIC_EVIDENCE_STATS.branches).toBeGreaterThanOrEqual(25);
        expect(matchHealthClinicCoverage('bupa-santiago', { ...focus, code: '13-SF267-26' })?.limits).toContain('Traslados médicos hospitalarios: tope anual de 10 UF.');
        expect(matchHealthClinicCoverage('bupa-santiago', { ...focus, code: '13-FCL177-26' })?.limits).toContain('Traslados médicos hospitalarios: tope anual de 5 UF.');
    });

    it('links Annex I results to page four without inheriting caps from a different page', () => {
        const plan = { ...focus, code: '13-SF267-26' };
        const davila = matchHealthClinicCoverage('davila-vespucio', plan);
        expect(davila).toMatchObject({ hospitalAndMajorOutpatientPct: 100, outpatientPct: 80, sourcePage: 4 });
        expect(davila?.sourceUrl).toContain('#page=4');
        expect(davila?.limits).toBeUndefined();
        expect(matchHealthClinicCoverage('hospital-clinico-uc', plan)).toMatchObject({
            hospitalOnly: true, hospitalAndMajorOutpatientPct: 100, outpatientPct: null, sourcePage: 2,
        });
    });

    it('matches the seven new northern sites without treating partial hospital rates as general', () => {
        const plan = { ...focus, code: '13-EFN47-26' };
        expect(healthClinicLabel('sede-iquique-tarapaca')).toBe('Clínica Tarapacá · Iquique');
        expect(matchHealthClinicCoverage('sede-iquique-redsalud', plan)).toMatchObject({
            hospitalAndMajorOutpatientPct: 70, outpatientPct: 50, sourcePage: 2,
        });
        expect(matchHealthClinicCoverage('sede-arica-san-jose', plan)).toMatchObject({
            hospitalAndMajorOutpatientPct: null, hospitalPartialPct: 70, outpatientPct: 50, sourcePage: 2,
        });
        expect(matchHealthClinicCoverage('sede-antofagasta-la-portada', plan)).toMatchObject({
            hospitalAndMajorOutpatientPct: null, hospitalPartialPct: 60, outpatientPct: 50,
        });
        expect(matchHealthClinicCoverage('sede-calama-andes-salud-el-loa', plan)).toMatchObject({
            hospitalAndMajorOutpatientPct: 50, outpatientPct: 50,
        });
        expect(matchHealthClinicCoverage('sede-iquique-redsalud', focus)).toBeNull();
    });

    it('links each reviewed source to the exact insurer host and page', () => {
        for (const item of healthClinicEvidenceFor('bupa-santiago')) {
            const url = new URL(item.sourceUrl);
            expect(url.origin).toBe(item.externalCopy ? 'https://cotizadorsalud.cl' : 'https://publicaproductos.consalud.cl');
            expect(url.pathname).toContain(item.planCode);
            expect(url.hash).toEqual(item.externalCopy ? '#page=1' : '#page=2');
        }
    });
});
