import { volumePromoLineTotal } from '@/lib/supermarket/basket';
import { optimizeBasket } from '@/lib/supermarket/basketOptimizer';
import { FRESH_PRICE_AGE_MS } from '@/lib/supermarket/catalogGaps';
import type { BasketDecisionInput, BasketDecisionResult, BasketDecisionRevision, BasketDecisionSnapshot } from '@/lib/types';

export function parseBasketDecisionAmount(raw: string): number | undefined {
  const text = raw.trim();
  if (!/^(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})$/.test(text)) return undefined;
  return Number(text.replaceAll('.', ''));
}

export function compareBasketDecisions(input: BasketDecisionInput): BasketDecisionResult {
  const { baskets, requested, deliveryByStore, budget, now } = input;
  const healthy = new Set(input.sources.filter(source => source.status === 'ok').map(source => source.store));
  const candidates = baskets.filter(basket => healthy.has(basket.store) && basket.items.length > 0);
  const validFee = (store: string) => {
    const fee = deliveryByStore[store];
    return typeof fee === 'number' && Number.isSafeInteger(fee) && fee >= 0;
  };
  // No convertir un plan con despacho a solo subtotal cuando desaparece una
  // tienda cotizada: la tarifa ingresada sigue siendo una restricción.
  const mode = Object.keys(deliveryByStore).some(validFee) ? 'with_delivery' : 'subtotal';
  if (mode === 'subtotal' && budget !== undefined) return { status: 'needs_delivery', mode };
  const eligible = candidates.filter(basket => mode === 'subtotal' || validFee(basket.store));
  const terms = new Map(requested.map(item => [item.term, item]));
  const options = new Map(requested.map(item => [item.term, [] as Array<
    typeof eligible[number]['items'][number] & { store: string }
  >]));
  const pricedStores = new Set<string>();
  for (const basket of eligible) {
    for (const item of basket.items) {
      const expected = terms.get(item.requestedTerm);
      const stamp = Date.parse(item.fetchedAt ?? '');
      if (!expected || item.store !== basket.store || item.requestedQuantity !== expected.quantity
        || item.requestedUnit !== expected.unit || !Number.isFinite(item.suppliedQuantity)
        || item.suppliedQuantity < expected.quantity
        || !Number.isFinite(stamp) || stamp < now - FRESH_PRICE_AGE_MS || stamp > now
        || !Number.isFinite(item.price) || item.price <= 0
        || !Number.isFinite(item.quantity) || item.quantity <= 0) continue;
      // Los descuentos que exigen mezclar productos en el mismo carro no
      // se heredan de la canasta completa cuando la repartimos.
      const lineTotal = volumePromoLineTotal(item.price, item.quantity, item.volumePromo?.group ? undefined : item.volumePromo);
      if (!Number.isFinite(lineTotal) || lineTotal <= 0) continue;
      options.get(item.requestedTerm)?.push({ ...item, store: basket.store, lineTotal });
      pricedStores.add(basket.store);
    }
  }
  const result = optimizeBasket(
    requested.map(item => ({ term: item.term, options: options.get(item.term) ?? [] })),
    eligible.map(basket => ({
      store: basket.store,
      minimumOrder: basket.minimumOrder,
      deliveryFee: mode === 'with_delivery' ? deliveryByStore[basket.store] : 0,
    })),
    // La UI solo compara hasta dos pedidos. Limita el trabajo síncrono en móvil.
    { maxStores: 2, defaultDeliveryFee: 0, searchNodeBudget: 2_000 },
  );
  if (result.plan.status !== 'complete') return { status: 'incomplete', mode };
  const fits = (total: number) => budget === undefined || Math.round(total) <= budget;
  if (!fits(result.plan.total)) return { status: 'over_budget', mode };
  const single = result.bestSingleStore;
  const simpler = result.plan.stores.length > 1 && single?.status === 'complete' && fits(single.total)
    ? single
    : null;
  return {
    status: 'ready', mode, cheapest: result.plan, simpler,
    provenOptimal: result.provenOptimal,
    comparedStores: [...pricedStores].sort(),
  };
}


/** Una consulta devuelta para otra lista no puede reemplazar el plan visible. */
export function sameBasketDecisionRequests(
  previous: BasketDecisionSnapshot['requested'],
  incoming: BasketDecisionSnapshot['requested'],
): boolean {
  return previous.length === incoming.length && previous.every(({ term, quantity, unit }, index) => {
    const item = incoming[index];
    return item?.term === term && item.quantity === quantity && item.unit === unit;
  });
}

type ReadyDecision = Extract<BasketDecisionResult, { status: 'ready' }>;
function economicPlanKey(plan: ReadyDecision['cheapest'] | null): string {
  if (!plan) return '';
  return JSON.stringify([...plan.stores].sort((a, b) => a.store.localeCompare(b.store)).map(store => [
    store.store, store.deliveryFee, store.subtotal,
    [...store.items].sort((a, b) => a.requestedTerm.localeCompare(b.requestedTerm)).map(item => [
      item.requestedTerm, item.sku ?? item.name, item.offerId, item.name, item.quantity, item.lineTotal,
    ]),
  ]));
}

export function describeBasketDecisionRevision(
  previous: BasketDecisionResult | null,
  next: BasketDecisionResult,
): BasketDecisionRevision {
  if (!previous) return { status: 'initial' };
  if (next.status !== 'ready') {
    return { status: previous.status === 'ready' ? 'unavailable' : 'unchanged' };
  }
  if (previous.status !== 'ready') return { status: 'restored' };
  if (previous.mode === next.mode
    && previous.cheapest.total === next.cheapest.total
    && economicPlanKey(previous.cheapest) === economicPlanKey(next.cheapest)
    && economicPlanKey(previous.simpler) === economicPlanKey(next.simpler)) {
    return { status: 'unchanged' };
  }
  return {
    status: 'changed',
    // A subtotal and a delivered quote are not comparable.
    ...(previous.mode === next.mode ? { beforeTotal: previous.cheapest.total } : {}),
    afterTotal: next.cheapest.total,
    ordersChanged: previous.cheapest.stores.length !== next.cheapest.stores.length,
  };
}
