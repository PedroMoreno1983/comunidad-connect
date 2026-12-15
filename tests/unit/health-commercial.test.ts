import { expect, it } from 'vitest';
import { commercialSheets } from '../../src/lib/health/clinicEvidence/commercial';
import { matchHealthClinicCoverage, matchMarketClinicSheet } from '../../src/lib/health/clinicCoverage';
import { clinicAnswer, parseClinicQuestion } from '../../src/lib/health/clinicLookup';
import { buildHealthMarketResponse, parseHealthMarketFilters } from '../../src/lib/health/market';

it('isolates externally hosted sheets from savings and from other periods', () => {
    expect(new Set(commercialSheets.map(r => r.planCode)).size).toBe(80);
    expect(new Set(commercialSheets.map(r => r.isapreCode)).size).toBe(6);
    for (const row of commercialSheets) {
        const plan = { isapreCode: row.isapreCode, code: row.planCode, period: row.catalogPeriod, careMode: row.careMode };
        expect(matchMarketClinicSheet(row.clinicId, plan)).toBe(row);
        expect(matchHealthClinicCoverage(row.clinicId, plan)).toBeNull();
        expect(matchMarketClinicSheet(row.clinicId, { ...plan, period: row.catalogPeriod === '202610' ? '202609' : '202610' })).toBeNull();
        expect(row.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
        expect(row.sourceUrl).toBe('https://cotizadorsalud.cl/pdf/' + row.planCode + '.pdf#page=1');
    }
});

it('uses the exact commercial code in chat and in the market', () => {
    const plan = { code: 'ST3264040', period: '202609', careMode: 'preferente' as const, name: 'Star',
        isapreCode: 67, priceUnit: 'UF' as const, basePrice: 2, regions: [13] };
    const filters = parseHealthMarketFilters(new URLSearchParams('clinic=bupa-santiago'))!;
    expect(buildHealthMarketResponse([plan], plan.period, filters).total).toBe(1);
    const query = parseClinicQuestion('¿Qué cubre el plan ST3264040 de Colmena en Clínica Bupa Santiago?')!;
    expect(query.code).toBe(plan.code);
    const reply = clinicAnswer([plan], plan.period, query);
    expect(reply).toContain('Copia externa');
    expect(reply).toContain('40 %');
    expect(reply).toContain('ambulatoria sin confirmar');
});

it('keeps the six October-only sheets separate and recognizes codes with letter suffixes', () => {
    const october = commercialSheets.filter(row => row.catalogPeriod === '202610');
    expect(new Set(october.map(row => row.planCode)).size).toBe(6);
    for (const code of ['NP3261005A', 'BCSLU2411C2', 'PPV25110', 'VPGO261057']) {
        expect(parseClinicQuestion('¿Qué cubre el plan ' + code + ' en Clínica Santa María?')?.code).toBe(code);
    }
    const question = parseClinicQuestion('¿Qué cubre el plan VPGO261057 en Clínica Santa María?')!;
    const reply = clinicAnswer([], '202609', question);
    expect(reply).toContain('10/2026');
    expect(reply).not.toContain('%');
});

it('distinguishes partial and unknown benefits from the full hospital group', () => {
    const find = (code: string, site: string) => commercialSheets.find(r => r.planCode === code && r.clinicId === site);
    expect(find('PPV25120', 'los-leones')).toMatchObject({ hospitalPartialPct: 90, hospitalAndMajorOutpatientPct: null, outpatientPct: 60 });
    expect(find('NP3261005D', 'sede-la-serena-redsalud-elqui')).toMatchObject({ hospitalAndMajorOutpatientPct: null, outpatientPct: 60 });
    expect(find('PROO113526', 'bio-bio')?.hospitalAndMajorOutpatientPct).toBe(90);
    expect(find('PROO113526', 'bupa-santiago')?.hospitalAndMajorOutpatientPct).toBe(100);
});
