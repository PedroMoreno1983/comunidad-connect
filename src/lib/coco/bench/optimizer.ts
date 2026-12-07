/**
 * Experimento del optimizador de canasta (hipótesis H3 de la postulación).
 *
 * Pregunta: ¿cuánto ahorra delegar la decisión de compra a un optimizador
 * exacto, comparado con lo que haría una persona o un agente sin él?
 *
 * Para cada canasta se comparan cuatro estrategias, todas con las mismas
 * reglas de despacho que usa CoCo (storeDelivery):
 *
 *   single     La mejor tienda única, contando despacho. Es lo que entrega un
 *              comparador de precios (compare_shopping_list).
 *   greedy     Cada producto en la tienda donde está más barato, sin mirar el
 *              despacho. Es lo que hace quien sigue el comparador producto a
 *              producto, y lo que suele proponer un modelo sin optimizador.
 *   opt2/opt3  El optimizador de CoCo (basketOptimizer.ts) con hasta 2 o 3
 *              tiendas.
 *   optAll     El optimizador sin límite práctico de tiendas (4), para
 *              comparar con greedy en igualdad de condiciones.
 *
 * Solo se usan los productos que todas las tiendas consideradas tienen: así
 * las cuatro estrategias compran exactamente lo mismo.
 *
 * Todo aquí es puro y determinista. Las canastas vienen de afuera: sintéticas
 * (syntheticInstances, con una semilla) o del catálogo real
 * (tests/coco-bench/optimizer.coco-bench.ts, con OPTIMIZER_SOURCE=catalog).
 */
import { MAX_STORES_LIMIT, optimizeBasket, storeDelivery } from '@/lib/supermarket/basketOptimizer';
import type { BasketOptimizerRequest, BasketOptimizerStoreRule } from '@/lib/types';

export interface OptimizerInstance {
    id: string;
    requests: BasketOptimizerRequest[];
    rules: BasketOptimizerStoreRule[];
    defaultDeliveryFee: number;
}

export interface StrategyTotal {
    total: number;
    stores: string[];
    /** false si alguna tienda usada queda bajo su pedido mínimo. */
    feasible: boolean;
}

export interface InstanceOutcome {
    id: string;
    items: number;
    droppedItems: number;
    single: StrategyTotal;
    greedy: StrategyTotal;
    opt2: StrategyTotal;
    opt3: StrategyTotal;
    optAll: StrategyTotal;
    /** La búsqueda exacta terminó en cada corrida: no hay plan más barato con esas reglas. */
    provenOptimal: { opt2: boolean; opt3: boolean; optAll: boolean };
    deliveryEstimated: boolean;
    elapsedMs: number;
}

/** Deja solo los productos que tienen precio en todas las tiendas. */
export function commonCoverage(instance: OptimizerInstance): { requests: BasketOptimizerRequest[]; stores: string[]; dropped: number } {
    const stores = [...new Set(instance.requests.flatMap(request => request.options.map(option => option.store)))].sort();
    const covered = instance.requests.filter(request => stores.every(store => request.options.some(option => option.store === store && Number.isFinite(option.lineTotal))));
    return { requests: covered, stores, dropped: instance.requests.length - covered.length };
}

function cheapestByStore(request: BasketOptimizerRequest) {
    const best = new Map<string, number>();
    for (const option of request.options) {
        const current = best.get(option.store);
        if (current === undefined || option.lineTotal < current) best.set(option.store, option.lineTotal);
    }
    return best;
}

/** Cada producto donde está más barato, sin mirar el despacho. */
export function greedyPlan(requests: BasketOptimizerRequest[], rules: BasketOptimizerStoreRule[], defaultDeliveryFee: number): StrategyTotal {
    const subtotals = new Map<string, number>();
    for (const request of requests) {
        const prices = [...cheapestByStore(request)].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
        if (!prices.length) continue;
        const [store, price] = prices[0];
        subtotals.set(store, (subtotals.get(store) ?? 0) + price);
    }
    let total = 0;
    let feasible = true;
    for (const [store, subtotal] of subtotals) {
        const rule = rules.find(item => item.store === store);
        if (rule?.minimumOrder && subtotal + 0.5 < rule.minimumOrder) feasible = false;
        total += subtotal + storeDelivery(rule, subtotal, defaultDeliveryFee).fee;
    }
    return { total, stores: [...subtotals.keys()].sort(), feasible };
}

export function runInstance(instance: OptimizerInstance): InstanceOutcome | null {
    const { requests, dropped } = commonCoverage(instance);
    if (!requests.length) return null;
    const startedAt = performance.now();
    const settings = (maxStores: number) => ({ maxStores, defaultDeliveryFee: instance.defaultDeliveryFee });
    const two = optimizeBasket(requests, instance.rules, settings(2));
    const three = optimizeBasket(requests, instance.rules, settings(3));
    const all = optimizeBasket(requests, instance.rules, settings(MAX_STORES_LIMIT));
    const elapsedMs = performance.now() - startedAt;
    const asTotal = (plan: typeof two.plan | null): StrategyTotal => ({
        total: plan?.total ?? Number.POSITIVE_INFINITY,
        stores: (plan?.stores ?? []).map(store => store.store).sort(),
        feasible: Boolean(plan && plan.status === 'complete'),
    });
    return {
        id: instance.id,
        items: requests.length,
        droppedItems: dropped,
        single: asTotal(two.bestSingleStore),
        greedy: greedyPlan(requests, instance.rules, instance.defaultDeliveryFee),
        opt2: asTotal(two.plan),
        opt3: asTotal(three.plan),
        optAll: asTotal(all.plan),
        provenOptimal: { opt2: two.provenOptimal, opt3: three.provenOptimal, optAll: all.provenOptimal },
        deliveryEstimated: [two, three, all].some(result => result.plan.stores.some(store => store.deliveryEstimated)),
        elapsedMs,
    };
}

export interface ExperimentSummary {
    instances: number;
    avgItems: number;
    droppedItems: number;
    /** Ahorro contra la mejor tienda única, en pesos y en porcentaje. */
    opt2: SavingsStats;
    opt3: SavingsStats;
    /** greedy contra la mejor tienda única: negativo es que greedy sale más caro. */
    greedy: SavingsStats;
    /** Canastas donde seguir el precio más bajo producto a producto sale más caro que una sola tienda. */
    greedyWorseThanSingle: number;
    /** Lo que greedy paga de más sobre el optimizador sin límite de tiendas. */
    greedyExcessOverOptimizer: { mean: number; median: number; meanPct: number };
    greedyInfeasible: number;
    provenOptimal: { opt2: number; opt3: number; optAll: number };
    deliveryEstimated: number;
    avgMs: number;
    p95Ms: number;
}

export interface SavingsStats {
    meanClp: number;
    medianClp: number;
    meanPct: number;
    /** Canastas con ahorro mayor que cero. */
    improved: number;
    maxClp: number;
}

const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
function quantile(values: number[], q: number) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

function savings(outcomes: InstanceOutcome[], pick: (outcome: InstanceOutcome) => StrategyTotal): SavingsStats {
    const clp = outcomes.map(outcome => outcome.single.total - pick(outcome).total);
    const pct = outcomes.map((outcome, index) => clp[index] / outcome.single.total);
    return {
        meanClp: mean(clp),
        medianClp: quantile(clp, 0.5),
        meanPct: mean(pct),
        improved: clp.filter(value => value > 0.5).length,
        maxClp: clp.length ? Math.max(...clp) : 0,
    };
}

export function summarizeExperiment(outcomes: InstanceOutcome[]): ExperimentSummary {
    const excess = outcomes.map(outcome => outcome.greedy.total - outcome.optAll.total);
    return {
        instances: outcomes.length,
        avgItems: mean(outcomes.map(outcome => outcome.items)),
        droppedItems: outcomes.reduce((sum, outcome) => sum + outcome.droppedItems, 0),
        opt2: savings(outcomes, outcome => outcome.opt2),
        opt3: savings(outcomes, outcome => outcome.opt3),
        greedy: savings(outcomes, outcome => outcome.greedy),
        greedyWorseThanSingle: outcomes.filter(outcome => outcome.greedy.total > outcome.single.total + 0.5).length,
        greedyExcessOverOptimizer: {
            mean: mean(excess),
            median: quantile(excess, 0.5),
            meanPct: mean(outcomes.map((outcome, index) => excess[index] / outcome.optAll.total)),
        },
        greedyInfeasible: outcomes.filter(outcome => !outcome.greedy.feasible).length,
        provenOptimal: {
            opt2: outcomes.filter(outcome => outcome.provenOptimal.opt2).length,
            opt3: outcomes.filter(outcome => outcome.provenOptimal.opt3).length,
            optAll: outcomes.filter(outcome => outcome.provenOptimal.optAll).length,
        },
        deliveryEstimated: outcomes.filter(outcome => outcome.deliveryEstimated).length,
        avgMs: mean(outcomes.map(outcome => outcome.elapsedMs)),
        p95Ms: quantile(outcomes.map(outcome => outcome.elapsedMs), 0.95),
    };
}

// ── Canastas sintéticas ──────────────────────────────────────────────────────

/** Generador con semilla (mulberry32): la misma semilla da las mismas canastas. */
export function seededRandom(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

/**
 * Supuestos del mundo sintético. No son datos medidos: sirven para mostrar el
 * mecanismo y para probar el código. Las cifras para la postulación salen del
 * catálogo real.
 */
export const SYNTHETIC_ASSUMPTIONS = {
    stores: ['Jumbo', 'Lider', 'Santa Isabel', 'Tottus', 'Unimarc'],
    itemsPerBasket: [8, 25] as const,
    /** Precio base de un producto, en pesos (log-uniforme). */
    basePrice: [600, 12_000] as const,
    quantity: [1, 3] as const,
    /** Nivel de precios de cada tienda frente al promedio. */
    storeLevel: [0.95, 1.07] as const,
    /** Variación de precio por producto y tienda (desviación aproximada). */
    itemNoise: 0.08,
    /** Probabilidad de que un producto esté en oferta en una tienda, y el descuento. */
    promoProbability: 0.12,
    promoDiscount: [0.2, 0.35] as const,
    deliveryFees: [2_490, 2_990, 3_490, 3_990],
    /** Despacho gratis sobre este monto en dos tiendas al azar. */
    freeDeliveryFrom: [39_990, 49_990],
    /** Pedido mínimo en una tienda al azar. */
    minimumOrder: 15_000,
};

export function syntheticInstances(count: number, seed = 20261207, itemsPerBasket: readonly [number, number] = SYNTHETIC_ASSUMPTIONS.itemsPerBasket): OptimizerInstance[] {
    const random = seededRandom(seed);
    const between = (low: number, high: number) => low + random() * (high - low);
    const integer = (low: number, high: number) => Math.floor(between(low, high + 1));
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const a = SYNTHETIC_ASSUMPTIONS;

    return Array.from({ length: count }, (_, index) => {
        const level = new Map(a.stores.map(store => [store, between(...a.storeLevel)]));
        const free = [...a.stores].sort(() => random() - 0.5).slice(0, a.freeDeliveryFrom.length);
        const minimumStore = pick(a.stores);
        const rules: BasketOptimizerStoreRule[] = a.stores.map(store => ({
            store,
            deliveryFee: pick(a.deliveryFees),
            freeDeliveryFrom: free.includes(store) ? a.freeDeliveryFrom[free.indexOf(store)] : undefined,
            minimumOrder: store === minimumStore ? a.minimumOrder : undefined,
        }));
        const items = integer(itemsPerBasket[0], itemsPerBasket[1]);
        const requests: BasketOptimizerRequest[] = Array.from({ length: items }, (_, item) => {
            const base = Math.exp(between(Math.log(a.basePrice[0]), Math.log(a.basePrice[1])));
            const quantity = integer(...a.quantity);
            return {
                term: `producto-${item + 1}`,
                options: a.stores.map(store => {
                    const noise = 1 + (random() + random() + random() - 1.5) * a.itemNoise * 2;
                    const promo = random() < a.promoProbability ? 1 - between(...a.promoDiscount) : 1;
                    const unit = Math.round((base * (level.get(store) ?? 1) * noise * promo) / 10) * 10;
                    return { store, lineTotal: unit * quantity };
                }),
            };
        });
        return { id: `sintetica-${String(index + 1).padStart(3, '0')}`, requests, rules, defaultDeliveryFee: 3_990 };
    });
}

// ── Informe ──────────────────────────────────────────────────────────────────

const clp = (value: number) => `${value < 0 ? '−' : ''}$${Math.round(Math.abs(value)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const pct = (value: number) => `${value < 0 ? '−' : ''}${(Math.abs(value) * 100).toFixed(1).replace('.', ',')} %`;

export function optimizerReport(input: { summary: ExperimentSummary; source: string; note: string; startedAt: string }) {
    const { summary: s } = input;
    const row = (label: string, stats: SavingsStats) =>
        `| ${label} | ${clp(stats.meanClp)} | ${clp(stats.medianClp)} | ${pct(stats.meanPct)} | ${stats.improved} de ${s.instances} | ${clp(stats.maxClp)} |`;
    return [
        '# Experimento del optimizador de canasta',
        '',
        `- Fecha: ${input.startedAt}`,
        `- Fuente: ${input.source}`,
        `- Canastas: ${s.instances}, con ${s.avgItems.toFixed(1).replace('.', ',')} productos en promedio${s.droppedItems ? ` (se dejaron fuera ${s.droppedItems} productos que no tenían precio en todas las tiendas)` : ''}`,
        `- ${input.note}`,
        '',
        '## Ahorro contra la mejor tienda única (con despacho)',
        '',
        '| Estrategia | Ahorro promedio | Mediana | Ahorro promedio % | Canastas que ahorran | Ahorro máximo |',
        '|---|---:|---:|---:|---:|---:|',
        row('Optimizador, hasta 2 tiendas', s.opt2),
        row('Optimizador, hasta 3 tiendas', s.opt3),
        row('Cada producto donde está más barato (sin mirar despacho)', s.greedy),
        '',
        '## Lo que cuesta no optimizar',
        '',
        `- Seguir el precio más bajo producto a producto salió **más caro que comprar todo en una sola tienda** en ${s.greedyWorseThanSingle} de ${s.instances} canastas (${pct(s.greedyWorseThanSingle / Math.max(1, s.instances))}).`,
        `- Frente al optimizador con las mismas tiendas disponibles, esa estrategia pagó en promedio ${clp(s.greedyExcessOverOptimizer.mean)} de más (${pct(s.greedyExcessOverOptimizer.meanPct)}; mediana ${clp(s.greedyExcessOverOptimizer.median)}).`,
        ...(s.greedyInfeasible ? [`- En ${s.greedyInfeasible} canastas esa estrategia dejó una tienda bajo su pedido mínimo: el pedido ni siquiera se podía hacer así.`] : []),
        '',
        '## Garantías y tiempo',
        '',
        `- Plan demostrado óptimo (la búsqueda exacta terminó): ${s.provenOptimal.opt2} de ${s.instances} canastas con hasta 2 tiendas (la configuración de CoCo), ${s.provenOptimal.opt3} con hasta 3 y ${s.provenOptimal.optAll} sin límite. En el resto queda el mejor plan encontrado y CoCo lo informa como no demostrado.`,
        `- Despacho estimado (sin valor real de la tienda) en ${s.deliveryEstimated} de ${s.instances} canastas.`,
        `- Tiempo del optimizador por canasta (tres corridas: 2, 3 y 4 tiendas): ${s.avgMs.toFixed(1).replace('.', ',')} ms en promedio, ${s.p95Ms.toFixed(1).replace('.', ',')} ms p95.`,
        '',
        '## Cómo leerlo',
        '',
        '- Las cuatro estrategias compran exactamente los mismos productos, con las mismas reglas de despacho, pedido mínimo y despacho gratis.',
        '- "Cada producto donde está más barato" representa lo que hace una persona siguiendo un comparador por producto, o un agente que decide con el modelo y sin optimizador. No es una medición de un modelo de lenguaje: esa comparación necesita una corrida con API.',
    ].join('\n');
}
