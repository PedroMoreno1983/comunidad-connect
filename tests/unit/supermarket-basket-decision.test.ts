import { describe, expect, it } from 'vitest';
import { compareBasketDecisions, describeBasketDecisionRevision, parseBasketDecisionAmount, sameBasketDecisionRequests } from '@/lib/supermarket/basketDecision';
import type { BasketDecisionInput, SupermarketBasketCandidate, SupermarketSearchCandidate } from '@/lib/types';

const now = Date.parse('2026-12-07T14:00:00Z');

function item(store: string, term: string, price: number, extra: Partial<SupermarketSearchCandidate> = {}): SupermarketSearchCandidate {
  return {
    id: `${store}-${term}`, name: term, store, requestedTerm: term, requestedQuantity: 1,
    quantity: 1, packUnits: 1, suppliedQuantity: 1, price, lineTotal: price,
    fetchedAt: '2026-12-07T12:00:00Z', ...extra,
  };
}

function basket(store: string, items: SupermarketSearchCandidate[], minimumOrder?: number): SupermarketBasketCandidate {
  return {
    store, channelType: 'retail', items, subtotal: items.reduce((sum, row) => sum + row.lineTotal, 0),
    coveredCount: items.length, requestedCount: 2, coveragePercent: items.length * 50,
    missingTerms: ['arroz', 'leche'].filter(term => !items.some(row => row.requestedTerm === term)),
    complete: items.length === 2, minimumOrder,
  };
}

function compare(input: Partial<BasketDecisionInput> = {}) {
  return compareBasketDecisions({
    now,
    requested: [{ term: 'arroz', quantity: 1 }, { term: 'leche', quantity: 1 }],
    baskets: [
      basket('Jumbo', [item('Jumbo', 'arroz', 1000), item('Jumbo', 'leche', 4000)]),
      basket('Tottus', [item('Tottus', 'arroz', 4000), item('Tottus', 'leche', 1000)]),
    ],
    sources: [{ store: 'Jumbo', status: 'ok' }, { store: 'Tottus', status: 'ok' }],
    deliveryByStore: {},
    ...input,
  });
}

describe('resident supermarket basket decision', () => {
  it('shows split and one-order plans with every delivery fee included', () => {
    const result = compare({ deliveryByStore: { Jumbo: 500, Tottus: 1000 } });
    expect(result).toMatchObject({
      status: 'ready', mode: 'with_delivery', comparedStores: ['Jumbo', 'Tottus'],
      cheapest: { total: 3500, deliveryTotal: 1500, itemsTotal: 2000, stores: [{ store: 'Jumbo' }, { store: 'Tottus' }] },
      simpler: { total: 5500, deliveryTotal: 500, stores: [{ store: 'Jumbo' }] },
    });
  });

  it('shows only one plan when an extra dispatch removes the split advantage', () => {
    expect(compare({ deliveryByStore: { Jumbo: 3200, Tottus: 4000 } }))
      .toMatchObject({ status: 'ready', cheapest: { total: 8200, stores: [{ store: 'Jumbo' }] }, simpler: null });
  });

  it('does not assume a missing dispatch is free but accepts an explicitly free one', () => {
    expect(compare({ deliveryByStore: { Jumbo: 0 } })).toMatchObject({
      status: 'ready', mode: 'with_delivery', comparedStores: ['Jumbo'], cheapest: { total: 5000 }, simpler: null,
    });
    expect(compare()).toMatchObject({
      status: 'ready', mode: 'subtotal', cheapest: { total: 2000 }, simpler: { total: 5000 },
    });
  });

  it('enforces budget only against a complete basket with dispatch amounts', () => {
    expect(compare({ budget: 3500 })).toEqual({ status: 'needs_delivery', mode: 'subtotal' });
    const deliveryByStore = { Jumbo: 500, Tottus: 1000 };
    expect(compare({ budget: 3500, deliveryByStore })).toMatchObject({ status: 'ready', simpler: null });
    expect(compare({ budget: 3499, deliveryByStore })).toEqual({ status: 'over_budget', mode: 'with_delivery' });
  });

  it('does not offer a partial list or route through a stale or degraded store', () => {
    const baskets = [
      basket('Jumbo', [item('Jumbo', 'arroz', 1000), item('Jumbo', 'leche', 2000, { fetchedAt: '2026-12-02T12:00:00Z' })]),
      basket('Tottus', [item('Tottus', 'leche', 1000)]),
    ];
    expect(compare({ baskets, sources: [{ store: 'Jumbo', status: 'ok' }, { store: 'Tottus', status: 'degraded' }] }))
      .toEqual({ status: 'incomplete', mode: 'subtotal' });
    expect(compare({ baskets, deliveryByStore: { Tottus: 1000 } })).toEqual({ status: 'incomplete', mode: 'with_delivery' });
  });

  it('respects known order minimums', () => {
    const grouped = { group: 'combo', minQuantity: 2, totalPrice: 500 };
    const baskets = [
      basket('Jumbo', [item('Jumbo', 'arroz', 1000, { lineTotal: 250, volumePromo: grouped }), item('Jumbo', 'leche', 4000)], 1400),
      basket('Tottus', [item('Tottus', 'leche', 1500)]),
    ];
    expect(compare({ baskets, deliveryByStore: { Jumbo: 0, Tottus: 0 } })).toMatchObject({
      status: 'ready', cheapest: { total: 5000, stores: [{ store: 'Jumbo' }] }, simpler: null,
    });
  });

  it('does not carry a combined promotion into an order that splits its qualifying items', () => {
    const promo = { group: 'combo', minQuantity: 2, totalPrice: 1200 };
    const baskets = [
      basket('Jumbo', [item('Jumbo', 'arroz', 1000, { lineTotal: 600, volumePromo: promo }), item('Jumbo', 'leche', 4000, { lineTotal: 600, volumePromo: promo })]),
      basket('Tottus', [item('Tottus', 'leche', 800)]),
    ];
    expect(compare({ baskets, deliveryByStore: { Jumbo: 0, Tottus: 0 } })).toMatchObject({
      status: 'ready', cheapest: { total: 1800, stores: [{ store: 'Jumbo' }, { store: 'Tottus' }] },
    });
  });

  it('rejects shorter quantity or mismatched units rather than treating them as equivalent', () => {
    expect(compare({ requested: [{ term: 'arroz', quantity: 2, unit: 'kg' }, { term: 'leche', quantity: 1 }] }))
      .toEqual({ status: 'incomplete', mode: 'subtotal' });
  });

  it('parses whole Chilean pesos without converting blanks or decimals to zero', () => {
    expect(['0', '1.500', '10000', '', '-1', '2,5', '1e3', '1.5'].map(parseBasketDecisionAmount))
      .toEqual([0, 1500, 10000, undefined, undefined, undefined, undefined, undefined]);
  });
});


describe('replanificación con un nuevo estado del catálogo', () => {
  const fees = { Jumbo: 500, Tottus: 1000 };

  it('rehace la compra cuando el precio pierde la ventaja del reparto, con el mismo presupuesto', () => {
    const previous = compare({ deliveryByStore: fees, budget: 5500 });
    const next = compare({
      deliveryByStore: fees, budget: 5500,
      baskets: [
        basket('Jumbo', [item('Jumbo', 'arroz', 1000), item('Jumbo', 'leche', 4000)]),
        basket('Tottus', [item('Tottus', 'arroz', 4000), item('Tottus', 'leche', 5000)]),
      ],
    });
    expect(next).toMatchObject({ status: 'ready', cheapest: { total: 5500, stores: [{ store: 'Jumbo' }] } });
    expect(describeBasketDecisionRevision(previous, next))
      .toEqual({ status: 'changed', beforeTotal: 3500, afterTotal: 5500, ordersChanged: true });
  });

  it('retira el plan si desaparece un producto o si su nueva compra supera el límite', () => {
    const previous = compare({ deliveryByStore: fees, budget: 4000 });
    const lostTottus = compare({
      deliveryByStore: fees, budget: 4000,
      baskets: [basket('Jumbo', [item('Jumbo', 'arroz', 1000), item('Jumbo', 'leche', 4000)])],
    });
    expect(lostTottus.status).toBe('over_budget');
    expect(describeBasketDecisionRevision(previous, lostTottus)).toEqual({ status: 'unavailable' });

    const missing = compare({
      deliveryByStore: fees,
      baskets: [basket('Jumbo', [item('Jumbo', 'arroz', 1000)]), basket('Tottus', [])],
    });
    expect(missing).toEqual({ status: 'incomplete', mode: 'with_delivery' });
    expect(describeBasketDecisionRevision(previous, missing)).toEqual({ status: 'unavailable' });
  });

  it('no reemplaza el despacho cotizado por un subtotal ni asume tarifa para otra tienda', () => {
    const next = compare({
      deliveryByStore: { Tottus: 1000 },
      baskets: [basket('Jumbo', [item('Jumbo', 'arroz', 1000), item('Jumbo', 'leche', 4000)])],
    });
    expect(next).toEqual({ status: 'incomplete', mode: 'with_delivery' });
  });

  it('cambia a un pedido cuando se edita la tarifa de entrega', () => {
    const previous = compare({ deliveryByStore: fees });
    const next = compare({ deliveryByStore: { ...fees, Tottus: 4000 } });
    expect(next).toMatchObject({ status: 'ready', cheapest: { total: 5500, stores: [{ store: 'Jumbo' }] } });
    expect(describeBasketDecisionRevision(previous, next).status).toBe('changed');
  });

  it('distingue revisión sin cambios, sustitución al mismo precio y plan recuperado', () => {
    const previous = compare({ deliveryByStore: fees });
    expect(describeBasketDecisionRevision(previous, compare({ deliveryByStore: fees }))).toEqual({ status: 'unchanged' });
    const substitute = compare({
      deliveryByStore: fees,
      baskets: [
        basket('Jumbo', [item('Jumbo', 'arroz', 1000, { name: 'Arroz marca distinta' }), item('Jumbo', 'leche', 4000)]),
        basket('Tottus', [item('Tottus', 'leche', 1000)]),
      ],
    });
    expect(describeBasketDecisionRevision(previous, substitute)).toMatchObject({ status: 'changed', beforeTotal: 3500, afterTotal: 3500 });
    expect(describeBasketDecisionRevision(compare({ baskets: [] }), substitute)).toEqual({ status: 'restored' });
  });

  it('rechaza una respuesta de catálogo para otra lista o cantidad', () => {
    const initial = [{ term: 'arroz', quantity: 2, unit: 'kg' as const }];
    expect(sameBasketDecisionRequests(initial, [...initial])).toBe(true);
    expect(sameBasketDecisionRequests(initial, [{ term: 'arroz', quantity: 1, unit: 'kg' }])).toBe(false);
    expect(sameBasketDecisionRequests(initial, [{ term: 'harina', quantity: 2, unit: 'kg' }])).toBe(false);
  });
});
