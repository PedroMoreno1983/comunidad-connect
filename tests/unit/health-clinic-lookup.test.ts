import { expect, it } from 'vitest';
import { clinicLookup } from '../../src/lib/health/clinicLookup';
import { buildHealthMarketResponse, parseHealthMarketFilters } from '../../src/lib/health/market';

const plan = { code: '13-LF187-26', name: 'Life', careMode: 'preferente', period: '202610',
    isapreCode: 107, regions: [13], priceUnit: 'UF', basePrice: 3 } as const;
const plans = [{ ...plan, regions: [13] }];

it('asks for a site and never transfers a network rate to UC', () => {
    expect(clinicLookup(plans, plan.period, 'davila').choices).toHaveLength(2);
    expect(clinicLookup(plans, plan.period, 'id:davila').results?.[0]).toMatchObject({ outpatientPct: 80, sourcePage: 4 });
    expect(clinicLookup(plans, plan.period, 'Hospital Clinico UC').results?.[0]).toMatchObject({ hospitalOnly: true, outpatientPct: null });
    expect(clinicLookup(plans, '202609', 'Hospital Clinico UC').total).toBe(0);
    expect(clinicLookup(plans, plan.period, 'Hospital Clinico UC', '', 'Colmena').total).toBe(0);
});

it('filters the complete catalog before pagination and rejects unknown sites', () => {
    const filters = parseHealthMarketFilters(new URLSearchParams('clinic=davila'))!;
    const all = [...Array.from({ length: 16 }, (_, n) => ({ ...plans[0], code: String(n) })), ...plans];
    expect(buildHealthMarketResponse(all, plan.period, filters)).toMatchObject({ total: 1, plans });
    expect(parseHealthMarketFilters(new URLSearchParams('clinic=unknown'))).toBeNull();
});
