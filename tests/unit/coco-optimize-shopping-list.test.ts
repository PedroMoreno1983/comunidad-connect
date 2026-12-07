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

/** Cliente mínimo: la lista no está guardada, así que no hay enlace. */
function admin(): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe('CoCo: optimize_shopping_list', () => {
  beforeEach(() => {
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
    const result = await optimizeShoppingListForUser(admin(), 'user-1', {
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
    const result = await optimizeShoppingListForUser(admin(), 'user-1', {
      body: 'arroz, yogur', delivery_fee: '0', max_stores: 2,
    });
    if ('error' in result) throw new Error(result.error);
    // Lider arroz 1.000 + Jumbo yogur 1.500 = 2.500, contra Lider sola 3.500.
    expect(result.total).toBe(2500);
    expect(result.ahorro_vs_mejor_tienda_unica).toBe(1000);
    expect(result.compras.map(compra => compra.tienda).sort()).toEqual(['Jumbo', 'Lider']);
  });

  it('rechaza tiendas que no conoce', async () => {
    const result = await optimizeShoppingListForUser(admin(), 'user-1', { body: 'arroz', stores: 'Walmart USA' });
    expect(result).toHaveProperty('error');
  });
});
