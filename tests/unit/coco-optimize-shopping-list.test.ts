import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const catalog = vi.hoisted(() => ({
  comparePersistedSupermarkets: vi.fn(),
  fetchSupermarketStorePolicies: vi.fn(),
}));
vi.mock('@/lib/supermarket/catalog', () => catalog);

import { optimizeShoppingListForUser } from '@/lib/coco/shoppingTools';

function item(store: string, requestedTerm: string, name: string, lineTotal: number) {
  return { id: `${store}-${name}`, store, requestedTerm, name, lineTotal, price: lineTotal, quantity: 1, requestedQuantity: 1, packUnits: 1, suppliedQuantity: 1 };
}

const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];

/** Cliente mínimo: `savedListId` simula que la lista ya estaba guardada. */
function admin(savedListId?: string): SupabaseClient {
  return {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: savedListId ? { id: savedListId, title: '', body: 'arroz, yogur' } : null, error: null }),
        insert: async (row: Record<string, unknown>) => {
          inserts.push({ table, row });
          return { error: null };
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

describe('CoCo: optimize_shopping_list', () => {
  beforeEach(() => {
    inserts.length = 0;
    catalog.fetchSupermarketStorePolicies.mockResolvedValue([{ store: 'aCuenta', minimumOrder: 100_000 }]);
    catalog.comparePersistedSupermarkets.mockResolvedValue({
      comparisons: [
        { store: 'Jumbo', items: [item('Jumbo', 'arroz', 'Arroz grado 1 1 kg', 2000), item('Jumbo', 'yogur', 'Yogur frutilla con azúcar 1 kg', 1500)] },
        { store: 'Lider', items: [item('Lider', 'arroz', 'Arroz grado 2 1 kg', 1000), item('Lider', 'yogur', 'Yogur natural sin azúcar 1 kg', 2500)] },
        { store: 'aCuenta', items: [item('aCuenta', 'arroz', 'Arroz 1 kg', 500)] },
      ],
      alternativesByTerm: {
        yogur: [item('Jumbo', 'yogur', 'Yogur natural sin azúcar añadida 1 kg', 1800)],
      },
    });
  });

  it('reparte la lista, cobra despacho y respeta lo que la persona evita', async () => {
    const result = await optimizeShoppingListForUser(admin(), 'user-1', undefined, {
      body: 'arroz, yogur', avoid: 'sin azúcar añadida', delivery_fee: '1000', max_stores: 2,
    });
    if ('error' in result) throw new Error(result.error);

    // aCuenta no llega a su mínimo. El yogur con azúcar de Jumbo se cambia por
    // su equivalente sin azúcar, y aun así gana Lider: 3.500 + 1.000 frente a
    // Jumbo sola (3.800 + 1.000) o repartida (2.800 + 2.000).
    expect(result.estado).toBe('completa');
    expect(result.compras.map(compra => compra.tienda)).toEqual(['Lider']);
    expect(result.compras[0].productos.map(producto => producto.producto)).toEqual([
      'Arroz grado 2 1 kg',
      'Yogur natural sin azúcar 1 kg',
    ]);
    expect(result.total).toBe(4500);
    expect(result.excluidos_por_preferencia).toEqual([
      { pedido: 'yogur', tienda: 'Jumbo', producto: 'Yogur frutilla con azúcar 1 kg' },
    ]);
  });

  it('dice cuánto ahorra frente a la mejor tienda única', async () => {
    const result = await optimizeShoppingListForUser(admin(), 'user-1', undefined, {
      body: 'arroz, yogur', delivery_fee: '0', max_stores: 2,
    });
    if ('error' in result) throw new Error(result.error);
    // Lider arroz 1.000 + Jumbo yogur 1.500 = 2.500, contra Lider sola 3.500.
    expect(result.total).toBe(2500);
    expect(result.ahorro_vs_mejor_tienda_unica).toBe(1000);
    expect(result.compras.map(compra => compra.tienda).sort()).toEqual(['Jumbo', 'Lider']);
  });

  it('usa el despacho registrado de cada tienda y su despacho gratis', async () => {
    catalog.fetchSupermarketStorePolicies.mockResolvedValue([
      { store: 'Lider', deliveryFee: 2990, freeDeliveryFrom: 3000 },
      { store: 'Jumbo', deliveryFee: 500 },
      { store: 'aCuenta', minimumOrder: 100_000 },
    ]);
    const result = await optimizeShoppingListForUser(admin(), 'user-1', undefined, { body: 'arroz, yogur', max_stores: 1 });
    if ('error' in result) throw new Error(result.error);
    // Lider 3.500 con despacho gratis frente a Jumbo 3.500 + 500.
    expect(result.compras).toHaveLength(1);
    expect(result.compras[0]).toMatchObject({ tienda: 'Lider', despacho: 0, despacho_estimado: false });
    expect(result.total).toBe(3500);
  });

  it('da un enlace por tienda con solo sus productos y registra el ahorro', async () => {
    const listId = '11111111-2222-4333-8444-555555555555';
    const result = await optimizeShoppingListForUser(admin(listId), 'user-1', '22222222-3333-4444-8555-666666666666', {
      list_id: listId, delivery_fee: '0', max_stores: 2,
    });
    if ('error' in result) throw new Error(result.error);
    const byStore = Object.fromEntries(result.compras.map(compra => [compra.tienda, compra.enlace]));
    expect(byStore.Lider).toBe(`/resident/supermercado?list=${listId}&store=Lider&only=arroz`);
    expect(byStore.Jumbo).toBe(`/resident/supermercado?list=${listId}&store=Jumbo&only=yogur`);

    expect(inserts).toHaveLength(1);
    expect(inserts[0].table).toBe('supermarket_basket_optimizations');
    expect(inserts[0].row).toMatchObject({
      user_id: 'user-1',
      community_id: '22222222-3333-4444-8555-666666666666',
      total: 2500,
      store_count: 2,
      // Jumbo y Lider empatan en 3.500 solas: el empate va por orden alfabético.
      best_single_store: 'Jumbo',
      best_single_total: 3500,
      savings: 1000,
      proven_optimal: true,
      delivery_estimated: false,
    });
  });

  it('rechaza tiendas que no conoce', async () => {
    const result = await optimizeShoppingListForUser(admin(), 'user-1', undefined, { body: 'arroz', stores: 'Walmart USA' });
    expect(result).toHaveProperty('error');
  });
});

describe('enlace de compra repartida', () => {
  it('lee los productos de la tienda y filtra la lista sin importar acentos', async () => {
    const { listItemsForStore, onlyTermsFromLink } = await import('@/lib/supermarket/savedLists');
    const terms = onlyTermsFromLink('arroz|azúcar| |arroz');
    expect(terms).toEqual(['arroz', 'azúcar']);
    const items = [{ term: 'arroz' }, { term: 'azucar' }, { term: 'leche' }];
    expect(listItemsForStore(items, terms).map(item => item.term)).toEqual(['arroz', 'azucar']);
    expect(listItemsForStore(items, onlyTermsFromLink(null))).toHaveLength(3);
  });

  it('"llévame ahí" conserva los productos de la tienda', async () => {
    const id = '11111111-2222-4333-8444-555555555555';
    const reply = `[Abrir carro en Santa Isabel](/resident/supermercado?list=${id}&store=Santa+Isabel&only=arroz%7Cleche+entera)`;
    const { latestShoppingListLink } = await import('@/lib/coco/shoppingTools');
    expect(latestShoppingListLink([{ role: 'assistant', content: reply }]))
      .toBe(`/resident/supermercado?list=${id}&store=Santa+Isabel&only=arroz%7Cleche+entera`);
  });
});
