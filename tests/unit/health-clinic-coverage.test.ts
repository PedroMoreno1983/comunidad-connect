import { describe, expect, it } from 'vitest';
import { healthClinicEvidenceFor, healthClinicLabel, matchHealthClinicCoverage, readHealthClinicSelection } from '@/lib/health/clinicCoverage';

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
        const entries = healthClinicEvidenceFor('redsalud-santiago');
        expect(entries.map(item => [item.planCode, item.hospitalAndMajorOutpatientPct, item.outpatientPct])).toEqual([
            ['13-FCL3307-26', 90, 70], ['13-LF147-26', 100, 70], ['13-LF187-26', 100, 80],
        ]);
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

    it('links each reviewed source to the exact insurer host and page', () => {
        for (const item of healthClinicEvidenceFor('bupa-santiago')) {
            const url = new URL(item.sourceUrl);
            expect(url.origin).toBe('https://publicaproductos.consalud.cl');
            expect(url.pathname).toContain(item.planCode);
            expect(url.hash).toEqual('#page=2');
        }
    });
});
