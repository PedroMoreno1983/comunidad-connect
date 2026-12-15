import { foldAccents } from '@/lib/supermarket/text';
import type {
  BasketOptimizerOption,
  BasketOptimizerPlan,
  BasketOptimizerRequest,
  BasketOptimizerResult,
  BasketOptimizerSettings,
  BasketOptimizerStorePlan,
  BasketOptimizerStoreRule,
} from '@/lib/types';

/**
 * Optimizador de canasta: dada una lista con sus equivalentes por tienda, arma
 * la compra de menor costo total (productos + despacho) repartida en a lo más
 * `maxStores` cadenas, respetando el pedido mínimo de cada una.
 *
 * Es determinista y no llama a nada externo: el modelo interpreta lo que pide
 * la persona y este módulo decide. La misma entrada da siempre el mismo plan.
 *
 * Cómo decide:
 *  1. Recorre todas las combinaciones de tiendas de tamaño 1..maxStores (con 6
 *     cadenas y maxStores 3 son 41 combinaciones).
 *  2. En cada combinación asigna cada producto a su tienda más barata. Sin
 *     pedido mínimo ni despacho gratis por monto, esto ya es el óptimo de esa
 *     combinación, porque el despacho de cada tienda es fijo.
 *  3. Si una tienda queda bajo su mínimo, le mueve los productos que menos
 *     encarecen la compra hasta alcanzarlo; si no puede, la combinación no sirve.
 *  4. Mejora local: mueve productos sueltos o vacía tiendas enteras mientras el
 *     total baje y se respeten los mínimos (captura el despacho gratis por monto).
 *  4b. Con ese plan como cota, una búsqueda exacta por ramificación y poda
 *     prueba que es el óptimo de la combinación o encuentra uno mejor. Si la
 *     lista es tan grande que se agota el presupuesto de nodos, queda el mejor
 *     encontrado y `provenOptimal` lo informa.
 *  5. Gana la combinación que cubre más productos; a igual cobertura, la de
 *     menor total; a igual total, la de menos tiendas y luego orden alfabético.
 *
 * Los totales de línea se toman tal como vienen. Las promociones "Combina N x $P"
 * entre productos distintos de una misma tienda no se suman aquí: el total
 * nunca promete un ahorro que dependa de comprar todo en un solo lugar.
 */

export const DEFAULT_MAX_STORES = 2;
export const MAX_STORES_LIMIT = 4;
/**
 * Despacho supuesto cuando no se conoce el de la tienda. Las cadenas cobran
 * según comuna y franja, y varias lo regalan sobre cierto monto: este valor
 * evita que el optimizador reparta la compra solo porque el despacho "no cuesta".
 */
export const DEFAULT_DELIVERY_FEE_ESTIMATE = 3_990;

const MAX_IMPROVEMENT_ROUNDS = 500;
/**
 * Nodos de la búsqueda exacta por combinación de tiendas. Alcanza para listas
 * normales; en una lista enorme queda el mejor plan heurístico encontrado y el
 * resultado lo dice (`provenOptimal: false`).
 */
export const DEFAULT_SEARCH_NODE_BUDGET = 150_000;

interface Indexed<T extends BasketOptimizerOption> {
  term: string;
  /** Mejor opción por tienda. */
  byStore: Map<string, T>;
}

type Assignment = Map<number, string>;

function validAmount(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function indexRequests<T extends BasketOptimizerOption>(
  requests: BasketOptimizerRequest<T>[],
  allowed: Set<string> | null,
): Indexed<T>[] {
  return requests.map(request => {
    const byStore = new Map<string, T>();
    for (const option of request.options) {
      if (!option.store || !Number.isFinite(option.lineTotal) || option.lineTotal < 0) continue;
      if (allowed && !allowed.has(option.store)) continue;
      const current = byStore.get(option.store);
      if (!current || option.lineTotal < current.lineTotal) byStore.set(option.store, option);
    }
    return { term: request.term, byStore };
  });
}

/**
 * Despacho de una tienda para un subtotal: gratis sobre su monto, el registrado
 * o, si no se conoce, el estimado. Exportado para que el experimento de
 * CoCo-Bench (bench/optimizer.ts) cobre el despacho igual que el optimizador.
 */
export function storeDelivery(
  rule: BasketOptimizerStoreRule | undefined,
  subtotal: number,
  defaultDeliveryFee: number,
): { fee: number; estimated: boolean } {
  const freeFrom = validAmount(rule?.freeDeliveryFrom);
  if (freeFrom !== undefined && subtotal + 0.5 >= freeFrom) return { fee: 0, estimated: false };
  const known = validAmount(rule?.deliveryFee);
  return known !== undefined
    ? { fee: known, estimated: false }
    : { fee: defaultDeliveryFee, estimated: true };
}

function combinations(stores: string[], maxSize: number): string[][] {
  const result: string[][] = [];
  const walk = (start: number, current: string[]) => {
    if (current.length > 0) result.push([...current]);
    if (current.length === maxSize) return;
    for (let index = start; index < stores.length; index += 1) {
      current.push(stores[index]);
      walk(index + 1, current);
      current.pop();
    }
  };
  walk(0, []);
  return result;
}

class PlanEvaluator<T extends BasketOptimizerOption> {
  private readonly rules: Map<string, BasketOptimizerStoreRule>;

  constructor(
    private readonly requests: Indexed<T>[],
    rules: BasketOptimizerStoreRule[],
    private readonly defaultDeliveryFee: number,
  ) {
    this.rules = new Map(rules.map(rule => [rule.store, rule]));
  }

  subtotals(assignment: Assignment): Map<string, number> {
    const totals = new Map<string, number>();
    for (const [index, store] of assignment) {
      const option = this.requests[index].byStore.get(store) as T;
      totals.set(store, (totals.get(store) ?? 0) + option.lineTotal);
    }
    return totals;
  }

  minimumOrder(store: string): number | undefined {
    const minimum = validAmount(this.rules.get(store)?.minimumOrder);
    return minimum && minimum > 0 ? minimum : undefined;
  }

  delivery(store: string, subtotal: number): { fee: number; estimated: boolean } {
    return storeDelivery(this.rules.get(store), subtotal, this.defaultDeliveryFee);
  }

  /** Total de la asignación, o null si alguna tienda usada queda bajo su mínimo. */
  cost(assignment: Assignment): number | null {
    let total = 0;
    for (const [store, subtotal] of this.subtotals(assignment)) {
      const minimum = this.minimumOrder(store);
      if (minimum !== undefined && subtotal + 0.5 < minimum) return null;
      total += subtotal + this.delivery(store, subtotal).fee;
    }
    return total;
  }

  /** Lleva cada tienda usada a su mínimo con los traslados que menos encarecen. */
  repairMinimums(assignment: Assignment, stores: string[]): boolean {
    for (let guard = 0; guard <= this.requests.length * stores.length; guard += 1) {
      const subtotals = this.subtotals(assignment);
      const short = stores.find(store => {
        const subtotal = subtotals.get(store);
        const minimum = this.minimumOrder(store);
        return subtotal !== undefined && minimum !== undefined && subtotal + 0.5 < minimum;
      });
      if (!short) return true;
      let best: { index: number; delta: number } | null = null;
      for (const [index, store] of assignment) {
        if (store === short) continue;
        const target = this.requests[index].byStore.get(short);
        if (!target) continue;
        const delta = target.lineTotal - (this.requests[index].byStore.get(store) as T).lineTotal;
        if (!best || delta < best.delta) best = { index, delta };
      }
      if (!best) return false;
      assignment.set(best.index, short);
    }
    return false;
  }

  /** Traslados sueltos y vaciado de tiendas mientras el total baje. */
  improve(assignment: Assignment, stores: string[]): void {
    let current = this.cost(assignment);
    if (current === null) return;
    for (let round = 0; round < MAX_IMPROVEMENT_ROUNDS; round += 1) {
      let improved = false;
      for (const [index, from] of [...assignment]) {
        for (const to of stores) {
          if (to === from || !this.requests[index].byStore.has(to)) continue;
          assignment.set(index, to);
          const next = this.cost(assignment);
          if (next !== null && next < current - 0.5) {
            current = next;
            improved = true;
            break;
          }
          assignment.set(index, from);
        }
        if (improved) break;
      }
      if (!improved) {
        for (const drained of stores) {
          const moves = [...assignment].filter(([, store]) => store === drained);
          if (moves.length === 0) continue;
          const trial = new Map(assignment);
          let possible = true;
          for (const [index] of moves) {
            const alternative = stores
              .filter(store => store !== drained && this.requests[index].byStore.has(store))
              .sort((left, right) => (
                (this.requests[index].byStore.get(left) as T).lineTotal
                - (this.requests[index].byStore.get(right) as T).lineTotal
                || left.localeCompare(right)
              ))[0];
            if (!alternative) { possible = false; break; }
            trial.set(index, alternative);
          }
          if (!possible) continue;
          const next = this.cost(trial);
          if (next !== null && next < current - 0.5) {
            for (const [index, store] of trial) assignment.set(index, store);
            current = next;
            improved = true;
            break;
          }
        }
      }
      if (!improved) return;
    }
  }

  /**
   * Búsqueda exacta por ramificación y poda dentro de una combinación: parte
   * del plan heurístico como cota y solo lo reemplaza por uno más barato.
   * Devuelve false si se agotó el presupuesto de nodos (el plan sigue siendo
   * el mejor encontrado, pero no está demostrado que sea el óptimo).
   */
  exactSearch(assignment: Assignment, stores: string[], budget: { nodes: number }): boolean {
    const incumbent = this.cost(assignment);
    let bestCost = incumbent ?? Number.POSITIVE_INFINITY;
    const terms = [...assignment.keys()]
      .map(index => {
        const prices = stores.flatMap(store => {
          const option = this.requests[index].byStore.get(store);
          return option ? [{ store, price: option.lineTotal }] : [];
        }).sort((left, right) => left.price - right.price || left.store.localeCompare(right.store));
        return { index, prices, spread: prices[prices.length - 1].price - prices[0].price };
      })
      .sort((left, right) => right.spread - left.spread || left.index - right.index);
    const remainingMin: number[] = new Array(terms.length + 1).fill(0);
    for (let position = terms.length - 1; position >= 0; position -= 1) {
      remainingMin[position] = remainingMin[position + 1] + terms[position].prices[0].price;
    }
    // Lo más que aún puede sumar cada tienda desde cada posición: si una tienda
    // ya usada no alcanza su mínimo ni llevándose todo lo que queda, se poda.
    const remainingAvailable = new Map(stores.map(store => {
      const suffix: number[] = new Array(terms.length + 1).fill(0);
      for (let position = terms.length - 1; position >= 0; position -= 1) {
        const option = terms[position].prices.find(price => price.store === store);
        suffix[position] = suffix[position + 1] + (option?.price ?? 0);
      }
      return [store, suffix] as const;
    }));
    const unreachableMinimum = (position: number) => {
      for (const [store, subtotal] of subtotals) {
        if (subtotal <= 0) continue;
        const minimum = this.minimumOrder(store);
        if (minimum !== undefined && subtotal + (remainingAvailable.get(store)?.[position] ?? 0) + 0.5 < minimum) return true;
      }
      return false;
    };
    const current: Assignment = new Map();
    const subtotals = new Map<string, number>();
    let found: Assignment | null = null;
    let exhausted = false;

    const committedFees = () => {
      let fees = 0;
      for (const store of subtotals.keys()) {
        if ((subtotals.get(store) ?? 0) <= 0) continue;
        const rule = this.rules.get(store);
        // Con despacho gratis por monto el cargo aún puede desaparecer.
        if (validAmount(rule?.freeDeliveryFrom) !== undefined) continue;
        fees += validAmount(rule?.deliveryFee) ?? this.defaultDeliveryFee;
      }
      return fees;
    };

    const walk = (position: number, itemsSum: number) => {
      if (exhausted) return;
      budget.nodes -= 1;
      if (budget.nodes < 0) { exhausted = true; return; }
      if (itemsSum + remainingMin[position] + committedFees() >= bestCost - 0.5) return;
      if (unreachableMinimum(position)) return;
      if (position === terms.length) {
        const total = this.cost(current);
        if (total !== null && total < bestCost - 0.5) {
          bestCost = total;
          found = new Map(current);
        }
        return;
      }
      const { index, prices } = terms[position];
      for (const { store, price } of prices) {
        current.set(index, store);
        subtotals.set(store, (subtotals.get(store) ?? 0) + price);
        walk(position + 1, itemsSum + price);
        subtotals.set(store, (subtotals.get(store) ?? 0) - price);
        current.delete(index);
        if (exhausted) return;
      }
    };
    walk(0, 0);
    if (found) {
      assignment.clear();
      for (const [index, store] of found as Assignment) assignment.set(index, store);
    }
    return !exhausted;
  }

  plan(assignment: Assignment): BasketOptimizerPlan<T> {
    const grouped = new Map<string, Array<T & { requestedTerm: string }>>();
    [...assignment].sort(([left], [right]) => left - right).forEach(([index, store]) => {
      const option = this.requests[index].byStore.get(store) as T;
      grouped.set(store, [...(grouped.get(store) ?? []), { ...option, requestedTerm: this.requests[index].term }]);
    });
    const stores: BasketOptimizerStorePlan<T>[] = [...grouped.entries()].map(([store, items]) => {
      const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
      const delivery = this.delivery(store, subtotal);
      return {
        store,
        items,
        subtotal,
        deliveryFee: delivery.fee,
        deliveryEstimated: delivery.estimated,
        minimumOrder: this.minimumOrder(store),
        total: subtotal + delivery.fee,
      };
    }).sort((left, right) => right.subtotal - left.subtotal || left.store.localeCompare(right.store));
    const coveredTerms = this.requests.filter((_, index) => assignment.has(index)).map(request => request.term);
    const unresolvedTerms = this.requests.filter((_, index) => !assignment.has(index)).map(request => request.term);
    const itemsTotal = stores.reduce((sum, store) => sum + store.subtotal, 0);
    const deliveryTotal = stores.reduce((sum, store) => sum + store.deliveryFee, 0);
    return {
      status: coveredTerms.length === 0 ? 'empty' : unresolvedTerms.length === 0 ? 'complete' : 'partial',
      stores,
      coveredTerms,
      unresolvedTerms,
      itemsTotal,
      deliveryTotal,
      total: itemsTotal + deliveryTotal,
    };
  }
}

function emptyPlan(terms: string[]): BasketOptimizerPlan<never> {
  return {
    status: 'empty',
    stores: [],
    coveredTerms: [],
    unresolvedTerms: [...terms],
    itemsTotal: 0,
    deliveryTotal: 0,
    total: 0,
  };
}

function searchBest<T extends BasketOptimizerOption>(
  requests: Indexed<T>[],
  rules: BasketOptimizerStoreRule[],
  defaultDeliveryFee: number,
  maxStores: number,
  /** Nodos de la búsqueda exacta para cada combinación. */
  nodeBudget: number,
): { plan: BasketOptimizerPlan<T> | null; evaluated: number; exact: boolean } {
  const evaluator = new PlanEvaluator(requests, rules, defaultDeliveryFee);
  const stores = [...new Set(requests.flatMap(request => [...request.byStore.keys()]))].sort();
  const subsets = combinations(stores, Math.max(1, maxStores));
  let best: { covered: number; total: number; storeCount: number; key: string; assignment: Assignment } | null = null;
  let exact = true;

  for (const subset of subsets) {
    const assignment: Assignment = new Map();
    requests.forEach((request, index) => {
      const store = subset
        .filter(candidate => request.byStore.has(candidate))
        .sort((left, right) => (
          (request.byStore.get(left) as T).lineTotal - (request.byStore.get(right) as T).lineTotal
          || left.localeCompare(right)
        ))[0];
      if (store) assignment.set(index, store);
    });
    if (assignment.size === 0) continue;
    if (evaluator.repairMinimums(assignment, subset)) evaluator.improve(assignment, subset);
    if (!evaluator.exactSearch(assignment, subset, { nodes: nodeBudget })) exact = false;
    const total = evaluator.cost(assignment);
    if (total === null) continue;
    const used = [...new Set(assignment.values())].sort();
    const candidate = { covered: assignment.size, total, storeCount: used.length, key: used.join('|'), assignment };
    if (!best
      || candidate.covered > best.covered
      || (candidate.covered === best.covered && (
        candidate.total < best.total - 0.5
        || (Math.abs(candidate.total - best.total) <= 0.5 && (
          candidate.storeCount < best.storeCount
          || (candidate.storeCount === best.storeCount && candidate.key < best.key)
        ))
      ))) {
      best = candidate;
    }
  }

  return { plan: best ? evaluator.plan(best.assignment) : null, evaluated: subsets.length, exact };
}

export function optimizeBasket<T extends BasketOptimizerOption>(
  requests: BasketOptimizerRequest<T>[],
  rules: BasketOptimizerStoreRule[],
  settings: BasketOptimizerSettings,
): BasketOptimizerResult<T> {
  const allowed = settings.allowedStores?.length ? new Set(settings.allowedStores) : null;
  const indexed = indexRequests(requests, allowed);
  const maxStores = Math.min(MAX_STORES_LIMIT, Math.max(1, Math.round(settings.maxStores || DEFAULT_MAX_STORES)));
  const defaultDeliveryFee = validAmount(settings.defaultDeliveryFee) ?? DEFAULT_DELIVERY_FEE_ESTIMATE;

  const terms = indexed.map(request => request.term);
  const nodeBudget = Math.max(0, Math.round(settings.searchNodeBudget ?? DEFAULT_SEARCH_NODE_BUDGET));
  const best = searchBest(indexed, rules, defaultDeliveryFee, maxStores, nodeBudget);
  const single = maxStores === 1
    ? best
    : searchBest(indexed, rules, defaultDeliveryFee, 1, nodeBudget);
  const plan = best.plan ?? emptyPlan(terms);
  const bestSingleStore = single.plan;
  // Ambos planes se generan sobre los mismos pedidos indexados. Solo una
  // cobertura completa garantiza que incluyan exactamente la misma compra.
  const sameCoverage = plan.status === 'complete' && bestSingleStore?.status === 'complete';
  const budget = validAmount(settings.budget);

  return {
    plan,
    bestSingleStore,
    savingsVsBestSingleStore: sameCoverage ? Math.max(0, bestSingleStore.total - plan.total) : null,
    budget: plan.status === 'complete' && budget !== undefined && budget > 0
      ? { limit: budget, withinBudget: plan.total <= budget + 0.5, overBy: Math.max(0, plan.total - budget) }
      : null,
    provenOptimal: best.exact,
    evaluatedCombinations: best.evaluated + (maxStores === 1 ? 0 : single.evaluated),
  };
}

/**
 * "sin azúcar", "sin lactosa": la persona evita algo. Un producto queda fuera
 * si su nombre lo menciona, salvo cuando lo menciona negado ("sin azúcar").
 */
export function mentionsAvoided(name: string, avoided: string[]): boolean {
  const text = ` ${foldAccents(name).replace(/[^a-z0-9]+/g, ' ').trim()} `;
  return avoided.some(raw => {
    // "sin azúcar añadida" evita el azúcar, también la que no dice "añadida".
    const phrase = foldAccents(raw).replace(/[^a-z0-9]+/g, ' ').trim()
      .replace(/^(sin|no|evitar)\s+/, '')
      .replace(/\s+(anadid[oa]s?|agregad[oa]s?)$/, '')
      .trim();
    if (!phrase) return false;
    const pattern = new RegExp(`(^|\\s)(sin\\s+|0\\s+|cero\\s+)?${phrase.replace(/\s+/g, '\\s+')}[a-z]{0,4}(?=\\s)`, 'g');
    for (const match of text.matchAll(pattern)) {
      if (!match[2]) return true;
    }
    return false;
  });
}
