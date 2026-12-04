import { describe, expect, it } from 'vitest';
import {
    buildHealthMarketResponse, HEALTH_MARKET_INSURERS, parseHealthMarketFilters, toMarketPlan,
    type HealthMarketFilters,
} from '@/lib/health/market';

const start: HealthMarketFilters = { q: '', page: 1, insurer: 0, region: 0, mode: '' };
const mk = (code: number, num = 0, settings: { region?: number; mode?: string; price?: unknown } = {}) => toMarketPlan({
    isapre_code: code, plan_code: `TST-${code}-${num}`, period: '202609',
    name: 'PLAN CONSULTA SANTA MAR\u00c3\u008dA',
    regions: settings.region ? [settings.region] : [13],
    care_mode: settings.mode ?? 'preferente', price_unit: 'UF',
    base_price: settings.price === undefined ? 3.15 : settings.price,
});

describe('catálogo nacional de planes individuales', () => {
    it('incluye las siete aseguradoras abiertas y pagina sin perder planes', () => {
        const rows = HEALTH_MARKET_INSURERS.flatMap(({ code }) => Array.from({ length: 6 }, (_, k) => mk(code, k)));
        const responses = [1, 2, 3, 4].map(page => buildHealthMarketResponse(rows, '202609', { ...start, page }));
        expect(responses[0]).toMatchObject({ total: 42, period: '202609', page: 1, pages: 4 });
        expect(responses[0].insurers.map(item => item.total)).toEqual([6,6,6,6,6,6,6]);
        expect(responses.flatMap(result => result.plans).map(plan => plan.code)).toEqual(rows.map(plan => plan.code));
    });

    it('combina región, isapre, modalidad y texto, sin buscar nombres de clínicas como prueba de cobertura', () => {
        const rows = [mk(107, 1), mk(107, 2, { region: 8 }), mk(108, 1), mk(107, 3, { mode: 'cerrado' })];
        const query = new URLSearchParams('q=santa+maria&insurer=107&region=13&mode=preferente');
        const parsed = parseHealthMarketFilters(query)!;
        const res = buildHealthMarketResponse(rows, '202609', parsed);
        expect(res.total).toBe(1);
        expect(res.catalogTotal).toBe(4);
        expect(res.plans[0].code).toBe('TST-107-1');
        expect(res.plans[0].name).toContain('SANTA MARÍA');
        expect(buildHealthMarketResponse(rows, '202609', { ...start, q: 'TST1072' }).plans[0].code).toBe('TST-107-2');
    });

    it('cuenta planes verificados una vez, en el corte y modalidad exactos, sin convertir faltantes en exclusiones', () => {
        const verified = { ...mk(107), code: '13-SF267-26' }; // numerosas sedes, un solo plan
        const old = { ...verified, period: '202608' };
        const wrongMode = { ...verified, careMode: 'cerrado' as const };
        const open = mk(107, 2, { mode: 'libre_eleccion' });
        const unknown = mk(108);
        const result = buildHealthMarketResponse([verified, old, wrongMode, open, unknown], '202609', { ...start, insurer: 108 });
        expect(result.total).toBe(1);
        expect(result.insurers.find(row => row.code === 107)).toEqual({ code: 107, total: 3, networkPlans: 2, documented: 1 });
        expect(result.insurers.find(row => row.code === 108)).toEqual({ code: 108, total: 1, networkPlans: 1, documented: 0 });
        expect(buildHealthMarketResponse([old], '202608', start).insurers.find(row => row.code === 107)?.documented).toBe(0);
    });

    it('no inventa precios ni modalidad y distingue ausencia de región', () => {
        const unknown = { ...mk(107, 3, { mode: '?', price: null }), regions: [] };
        expect(unknown).toMatchObject({ basePrice: null, careMode: null });
        expect(buildHealthMarketResponse([unknown], '202609', { ...start, region: 13 }).total).toBe(0);
        expect(buildHealthMarketResponse([unknown], '202609', start).total).toBe(1);
    });

    it.each(['insurer=76', 'region=17', 'page=0', 'page=2.5', 'mode=convenio'])('rechaza filtros inválidos: %s', query => {
        expect(parseHealthMarketFilters(new URLSearchParams(query))).toBeNull();
    });
});
