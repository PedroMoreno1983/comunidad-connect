/**
 * Corre el experimento del optimizador de canasta y escribe el informe en
 * bench-results/optimizer/<fecha>/. No usa la API de ningún modelo.
 *
 *   npm run bench:optimizer                          # canastas sintéticas (sin red)
 *   OPTIMIZER_SOURCE=catalog npm run bench:optimizer # precios reales del catálogo
 *
 * El modo catalog lee el catálogo de supermercados de Supabase (solo lectura;
 * necesita NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY, como el QA) y
 * usa los productos de las listas públicas de tests/fixtures. Arma las mismas
 * opciones por tienda que optimize_shopping_list (shoppingTools.ts): el mismo
 * comparador, el mismo equivalente por tienda y las políticas de despacho.
 *
 * Variables: OPTIMIZER_INSTANCES (500 sintéticas), OPTIMIZER_RANDOM_BASKETS
 * (200 canastas al azar con productos reales, además de las listas tal cual),
 * OPTIMIZER_SEED, OPTIMIZER_MIN_STORE_COVERAGE (0,8: tiendas que tienen al menos
 * ese porcentaje de los productos), OPTIMIZER_OUT.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
    optimizerReport,
    runInstance,
    seededRandom,
    summarizeExperiment,
    syntheticInstances,
    SYNTHETIC_ASSUMPTIONS,
    type InstanceOutcome,
    type OptimizerInstance,
} from '@/lib/coco/bench/optimizer';
import { DEFAULT_DELIVERY_FEE_ESTIMATE } from '@/lib/supermarket/basketOptimizer';
import type { BasketOptimizerRequest, BasketOptimizerStoreRule } from '@/lib/types';

const source = process.env.OPTIMIZER_SOURCE || 'synthetic';
const seed = Number(process.env.OPTIMIZER_SEED || 20261207);

type PublicList = { name: string; source: string; lines: string[] };

async function catalogInstances(): Promise<{ instances: OptimizerInstance[]; note: string }> {
    const { comparePersistedSupermarkets, fetchSupermarketStorePolicies } = await import('@/lib/supermarket/catalog');
    const { parseGroupShoppingList } = await import('@/lib/supermarket/groupDomain');
    const { SUPERMARKET_STORES } = await import('@/lib/supermarket/basket');

    const lists = JSON.parse(readFileSync(path.resolve('tests/fixtures/supermarket-public-lists.json'), 'utf8')) as PublicList[];
    const parsed = lists.map(list => ({ list, items: parseGroupShoppingList(list.lines.join('\n'), true) }));
    const pool = new Map<string, { quantity: number; unit: ReturnType<typeof parseGroupShoppingList>[number]['unit'] }>();
    for (const { items } of parsed) for (const item of items) if (!pool.has(item.term)) pool.set(item.term, { quantity: item.quantity, unit: item.unit });
    const terms = [...pool.keys()];

    // Una lectura del catálogo por lista, del tamaño de lo que pide una persona,
    // igual que optimize_shopping_list. Pedir todos los productos de una vez
    // supera el statement_timeout de Supabase (corrida del 07-12-2026).
    const policies = await fetchSupermarketStorePolicies();
    const optionsByTerm = new Map<string, BasketOptimizerRequest['options']>(terms.map(term => [term, []]));
    const seen = new Set<string>();
    for (const { items } of parsed) {
        const pending = items.filter(item => !seen.has(item.term));
        if (!pending.length) continue;
        for (const item of pending) seen.add(item.term);
        const { comparisons } = await comparePersistedSupermarkets(
            pending.map(item => item.term),
            Object.fromEntries(pending.map(item => [item.term, pool.get(item.term)?.quantity ?? item.quantity])),
            Object.fromEntries(pending.map(item => [item.term, pool.get(item.term)?.unit])),
        );
        for (const basket of comparisons) {
            for (const item of basket.items) {
                if (Number.isFinite(item.lineTotal)) optionsByTerm.get(item.requestedTerm)?.push({ store: basket.store, lineTotal: item.lineTotal });
            }
        }
    }

    // Tiendas con buena cobertura: si una cadena tiene pocos de estos productos, compararla deja casi nada en común.
    const minCoverage = Number(process.env.OPTIMIZER_MIN_STORE_COVERAGE || 0.8);
    const coverage = SUPERMARKET_STORES.map(store => ({ store, share: terms.filter(term => optionsByTerm.get(term)?.some(option => option.store === store)).length / Math.max(1, terms.length) }));
    const stores = coverage.filter(item => item.share >= minCoverage).map(item => item.store as string);
    const rules: BasketOptimizerStoreRule[] = stores.map(store => {
        const policy = policies.find(row => row.store === store);
        return { store, minimumOrder: policy?.minimumOrder, deliveryFee: policy?.deliveryFee, freeDeliveryFrom: policy?.freeDeliveryFrom };
    });
    const request = (term: string): BasketOptimizerRequest => ({ term, options: (optionsByTerm.get(term) ?? []).filter(option => stores.includes(option.store)) });

    const instances: OptimizerInstance[] = parsed.map(({ list, items }) => ({
        id: `lista: ${list.name}`,
        requests: items.map(item => request(item.term)),
        rules,
        defaultDeliveryFee: DEFAULT_DELIVERY_FEE_ESTIMATE,
    }));
    const random = seededRandom(seed);
    const randomBaskets = Number(process.env.OPTIMIZER_RANDOM_BASKETS || 200);
    for (let index = 0; index < randomBaskets; index += 1) {
        const size = 8 + Math.floor(random() * 13);
        const chosen = [...terms].sort(() => random() - 0.5).slice(0, size);
        instances.push({ id: `al azar ${String(index + 1).padStart(3, '0')}`, requests: chosen.map(request), rules, defaultDeliveryFee: DEFAULT_DELIVERY_FEE_ESTIMATE });
    }
    const coverageText = coverage.map(item => `${item.store} ${(item.share * 100).toFixed(0)} %`).join(', ');
    const knownFees = rules.filter(rule => rule.deliveryFee !== undefined).map(rule => rule.store);
    return {
        instances,
        note: `Precios reales del catálogo de ConviveConnect leídos el ${new Date().toISOString().slice(0, 10)}. ${lists.length} listas públicas (tests/fixtures/supermarket-public-lists.json) con ${terms.length} productos, más ${randomBaskets} canastas armadas al azar con esos productos (semilla ${seed}). Cobertura por tienda: ${coverageText}; se comparan las que tienen al menos ${Math.round(minCoverage * 100)} %: ${stores.join(', ')}. Despacho conocido en: ${knownFees.join(', ') || 'ninguna'}; el resto usa el estimado de $${DEFAULT_DELIVERY_FEE_ESTIMATE.toLocaleString('es-CL')}.`,
    };
}

it('Experimento del optimizador', async () => {
    if (source !== 'synthetic' && source !== 'catalog') throw new Error(`OPTIMIZER_SOURCE debe ser synthetic o catalog, no ${source}`);
    const { instances, note } = source === 'catalog'
        ? await catalogInstances()
        : {
            instances: syntheticInstances(Number(process.env.OPTIMIZER_INSTANCES || 500), seed),
            note: `Canastas sintéticas (semilla ${seed}). Supuestos, no datos medidos: ${JSON.stringify(SYNTHETIC_ASSUMPTIONS)}. Sirven para mostrar el mecanismo; las cifras para la postulación salen del modo catalog.`,
        };
    const outcomes = instances.map(runInstance).filter((outcome): outcome is InstanceOutcome => outcome !== null);
    const summary = summarizeExperiment(outcomes);
    const startedAt = new Date().toISOString();
    const markdown = optimizerReport({ summary, source: source === 'catalog' ? 'catálogo real' : 'sintética', note, startedAt });
    const dir = path.resolve(process.env.OPTIMIZER_OUT || `bench-results/optimizer/${startedAt.replace(/[:.]/g, '-')}-${source}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'report.md'), markdown);
    writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ startedAt, source, note, summary, outcomes }, null, 2));
    console.log(`\n${markdown}\n\nInforme: ${path.join(dir, 'report.md')}`);
    expect(outcomes.length).toBeGreaterThan(0);
});
