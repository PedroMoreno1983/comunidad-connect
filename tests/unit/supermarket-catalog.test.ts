import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  calls: [] as string[],
  patterns: [] as string[],
  externalSearch: vi.fn(async () => []),
  cutoffs: [] as string[],
}));

vi.mock('server-only', () => ({}));

vi.mock('@/lib/supermarket/live', () => ({
  searchAllRetailerProducts: state.externalSearch,
}));

vi.mock('@/lib/supabase/supabaseAdmin', () => ({
  getSupabaseAdmin: () => ({
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Function not found' } }),
    from: () => {
      let store: string | undefined;
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          if (column === 'store') store = String(value);
          return query;
        },
        gte: (_column: string, value: string) => { state.cutoffs.push(value); return query; },
        ilike: (_column: string, pattern: string) => {
          state.patterns.push(pattern);
          return query;
        },
        order: () => query,
        limit: async () => {
          state.calls.push(store ?? 'global');
          if (!store) {
            return {
              data: [{
                id: 'jumbo-leche-polvo',
                store: 'Jumbo',
                name: 'Leche en polvo entera 800 g',
                brand: null,
                product_url: 'https://www.jumbo.cl/leche-polvo',
                image_url: null,
                price: 7800,
                list_price: null,
                in_stock: true,
                last_seen_at: new Date().toISOString(),
                channel_type: 'retail',
                pack_units: 1,
                minimum_packs: 1,
              }, {
                id: 'lider-irrelevant',
                store: 'Lider',
                name: 'Chocolate con leche 100 g',
                brand: null,
                product_url: 'https://super.lider.cl/chocolate',
                image_url: null,
                price: 500,
                list_price: null,
                in_stock: true,
                last_seen_at: new Date().toISOString(),
                channel_type: 'retail',
                pack_units: 1,
                minimum_packs: 1,
              }],
              error: null,
            };
          }
          if (store === 'Lider') {
            return {
              data: [{
                id: 'lider-leche-polvo',
                store: 'Lider',
                sku: '00780000000001',
                offer_id: 'offer-1',
                name: 'Leche en polvo entera 900 g',
                brand: null,
                product_url: 'https://super.lider.cl/leche-polvo',
                image_url: null,
                price: 7200,
                list_price: null,
                in_stock: true,
                last_seen_at: new Date().toISOString(),
                channel_type: 'retail',
                pack_units: 1,
                minimum_packs: 1,
              }],
              error: null,
            };
          }
          return { data: [], error: null };
        },
      };
      return query;
    },
  }),
}));

import { comparePersistedSupermarkets } from '@/lib/supermarket/catalog';

describe('comparePersistedSupermarkets', () => {
  beforeEach(() => {
    state.calls.length = 0;
    state.patterns.length = 0;
    state.cutoffs.length = 0;
    state.externalSearch.mockClear();
  });

  it('queries a store again when the global limit contains only irrelevant matches for it', async () => {
    const comparison = await comparePersistedSupermarkets(['leche en polvo']);

    expect(state.calls).toContain('global');
    expect(state.calls).toContain('Lider');
    expect(comparison.recommended?.store).toBe('Lider');
    expect(comparison.recommended?.coveragePercent).toBe(100);
  });

  it('solo consulta el catálogo reciente en modo rápido, incluso con tiendas sin cobertura', async () => {
    const start = Date.now();
    const result = await comparePersistedSupermarkets(['leche en polvo'], {}, {}, { freshOnly: true });
    expect(result.comparisons.some(basket => basket.items.length === 0)).toBe(true);
    expect(state.externalSearch).not.toHaveBeenCalled();
    expect(state.cutoffs.length).toBeGreaterThan(0);
    expect(state.cutoffs.every(cutoff => Date.parse(cutoff) >= start - 96 * 60 * 60 * 1000)).toBe(true);
  });

  it('uses a prefix query for short product names so generic substrings do not exhaust the limit', async () => {
    await comparePersistedSupermarkets(['te']);

    expect(state.patterns.length).toBeGreaterThan(0);
    expect(new Set(state.patterns)).toEqual(new Set(['te%', 'té%']));
  });
});
