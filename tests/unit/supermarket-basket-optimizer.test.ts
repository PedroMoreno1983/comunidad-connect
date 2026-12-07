import { describe, expect, it } from 'vitest';
import { mentionsAvoided, optimizeBasket } from '@/lib/supermarket/basketOptimizer';
import type { BasketOptimizerOption, BasketOptimizerRequest, BasketOptimizerStoreRule } from '@/lib/types';

type Option = BasketOptimizerOption & { name?: string };

function req(term: string, prices: Record<string, number>): BasketOptimizerRequest<Option> {
  return { term, options: Object.entries(prices).map(([store, lineTotal]) => ({ store, lineTotal })) };
}

const noDelivery = { defaultDeliveryFee: 0 };

describe('optimizador de canasta', () => {
  it('reparte entre dos tiendas cuando el ahorro supera el despacho extra', () => {
    const result = optimizeBasket([
      req('arroz', { Jumbo: 2000, Lider: 1200 }),
      req('aceite', { Jumbo: 3000, Lider: 4500 }),
      req('leche', { Jumbo: 1000, Lider: 1100 }),
    ], [], { maxStores: 2, defaultDeliveryFee: 500 });

    expect(result.plan.status).toBe('complete');
    expect(result.plan.stores.map(store => store.store).sort()).toEqual(['Jumbo', 'Lider']);
    // 1200 + 3000 + 1000 + 2 despachos de 500
    expect(result.plan.total).toBe(6200);
    // Mejor tienda única: Jumbo 6000 + 500
    expect(result.bestSingleStore?.total).toBe(6500);
    expect(result.savingsVsBestSingleStore).toBe(300);
  });

  it('no reparte si el despacho extra se come el ahorro', () => {
    const result = optimizeBasket([
      req('arroz', { Jumbo: 2000, Lider: 1200 }),
      req('aceite', { Jumbo: 3000, Lider: 4500 }),
      req('leche', { Jumbo: 1000, Lider: 1100 }),
    ], [], { maxStores: 2, defaultDeliveryFee: 3990 });

    expect(result.plan.stores.map(store => store.store)).toEqual(['Jumbo']);
    expect(result.plan.total).toBe(6000 + 3990);
    expect(result.plan.stores[0].deliveryEstimated).toBe(true);
    expect(result.savingsVsBestSingleStore).toBe(0);
  });

  it('usa el despacho conocido de la tienda y el despacho gratis por monto', () => {
    const rules: BasketOptimizerStoreRule[] = [
      { store: 'Lider', deliveryFee: 2990, freeDeliveryFrom: 5000 },
      { store: 'Jumbo', deliveryFee: 3490 },
    ];
    const result = optimizeBasket([
      req('arroz', { Jumbo: 2000, Lider: 2100 }),
      req('aceite', { Jumbo: 3000, Lider: 3100 }),
    ], rules, { maxStores: 2, defaultDeliveryFee: 9999 });

    // Lider: 5200 con despacho gratis; Jumbo: 5000 + 3490.
    expect(result.plan.stores.map(store => store.store)).toEqual(['Lider']);
    expect(result.plan.deliveryTotal).toBe(0);
    expect(result.plan.total).toBe(5200);
    expect(result.plan.stores[0].deliveryEstimated).toBe(false);
  });

  it('respeta el pedido mínimo moviendo productos a la tienda que queda corta', () => {
    const rules: BasketOptimizerStoreRule[] = [{ store: 'aCuenta', minimumOrder: 5000 }];
    const result = optimizeBasket([
      req('arroz', { aCuenta: 1000, Jumbo: 1500 }),
      req('aceite', { aCuenta: 3200, Jumbo: 3000 }),
      req('leche', { aCuenta: 1100, Jumbo: 1000 }),
    ], rules, { maxStores: 2, ...noDelivery });

    for (const store of result.plan.stores) {
      if (store.minimumOrder) expect(store.subtotal).toBeGreaterThanOrEqual(store.minimumOrder);
    }
    // aCuenta sola 5300 cumple el mínimo; combinada no alcanza 5000 → Jumbo 5500 o aCuenta 5300.
    expect(result.plan.total).toBe(5300);
    expect(result.plan.stores.map(store => store.store)).toEqual(['aCuenta']);
  });

  it('prefiere cubrir más productos antes que ser más barata', () => {
    const result = optimizeBasket([
      req('arroz', { Jumbo: 1000, Lider: 900 }),
      req('quinoa', { Jumbo: 5000 }),
    ], [], { maxStores: 1, ...noDelivery });

    expect(result.plan.status).toBe('complete');
    expect(result.plan.stores[0].store).toBe('Jumbo');
  });

  it('informa lo que no se encuentra en ninguna tienda', () => {
    const result = optimizeBasket([
      req('arroz', { Jumbo: 1000 }),
      req('caviar', {}),
    ], [], { maxStores: 2, ...noDelivery });

    expect(result.plan.status).toBe('partial');
    expect(result.plan.unresolvedTerms).toEqual(['caviar']);
  });

  it('limita las tiendas a las permitidas', () => {
    const result = optimizeBasket([
      req('arroz', { Jumbo: 1000, Lider: 500 }),
    ], [], { maxStores: 2, allowedStores: ['Jumbo'], ...noDelivery });

    expect(result.plan.stores.map(store => store.store)).toEqual(['Jumbo']);
  });

  it('marca cuando el total pasa el presupuesto', () => {
    const result = optimizeBasket([req('arroz', { Jumbo: 1000 })], [], {
      maxStores: 1, defaultDeliveryFee: 500, budget: 1200,
    });
    expect(result.budget).toEqual({ limit: 1200, withinBudget: false, overBy: 300 });
  });

  it('es determinista: la misma entrada da el mismo plan', () => {
    const requests = [
      req('arroz', { Jumbo: 1000, Lider: 1000, Unimarc: 1000 }),
      req('leche', { Jumbo: 900, Lider: 900, Unimarc: 900 }),
    ];
    const first = optimizeBasket(requests, [], { maxStores: 3, ...noDelivery });
    const second = optimizeBasket([...requests].map(request => ({ ...request, options: [...request.options].reverse() })), [], { maxStores: 3, ...noDelivery });
    expect(first.plan).toEqual(second.plan);
    // En empate gana la de menos tiendas y luego el orden alfabético.
    expect(first.plan.stores.map(store => store.store)).toEqual(['Jumbo']);
  });

  it('coincide con la búsqueda exhaustiva en canastas aleatorias', () => {
    let seed = 20261207;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const stores = ['Jumbo', 'Lider', 'Unimarc', 'aCuenta'];
    let mismatches = 0;
    const cases = 300;

    for (let run = 0; run < cases; run += 1) {
      const requests = Array.from({ length: 6 }, (_, index) => req(`p${index}`, Object.fromEntries(
        stores.filter(() => random() < 0.8).map(store => [store, 500 + Math.round(random() * 4500)]),
      )));
      const rules: BasketOptimizerStoreRule[] = stores.map(store => ({
        store,
        deliveryFee: Math.round(random() * 4000),
        minimumOrder: random() < 0.4 ? 3000 + Math.round(random() * 8000) : undefined,
        freeDeliveryFrom: random() < 0.3 ? 8000 + Math.round(random() * 8000) : undefined,
      }));
      const maxStores = 1 + Math.floor(random() * 3);
      const result = optimizeBasket(requests, rules, { maxStores, defaultDeliveryFee: 0 });
      const exact = bruteForce(requests, rules, maxStores);
      if (exact === null) continue;
      expect(result.plan.coveredTerms.length).toBeGreaterThanOrEqual(exact.covered);
      expect(result.provenOptimal).toBe(true);
      if (result.plan.coveredTerms.length === exact.covered && Math.abs(result.plan.total - exact.total) > 0.5) mismatches += 1;
    }
    expect(mismatches).toBe(0);
  });

  it('en una lista grande responde rápido y dice si alcanzó a probar el óptimo', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const stores = ['Jumbo', 'Santa Isabel', 'Lider', 'Unimarc', 'Tottus', 'aCuenta'];
    const requests = Array.from({ length: 40 }, (_, index) => req(`p${index}`, Object.fromEntries(
      stores.filter(() => random() < 0.85).map(store => [store, 500 + Math.round(random() * 6000)]),
    )));
    const rules = stores.map(store => ({ store, deliveryFee: 2990, minimumOrder: store === 'aCuenta' ? 30000 : undefined }));
    const started = Date.now();
    const result = optimizeBasket(requests, rules, { maxStores: 3, defaultDeliveryFee: 3990 });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.plan.status).toBe('complete');
    expect(result.plan.stores.length).toBeLessThanOrEqual(3);
    expect(result.provenOptimal).toBe(true);
    expect(result.plan.total).toBeLessThanOrEqual(result.bestSingleStore?.total ?? Infinity);

    // Sin búsqueda exacta, la heurística igual entrega un plan válido.
    const heuristic = optimizeBasket(requests, rules, { maxStores: 3, defaultDeliveryFee: 3990, searchNodeBudget: 0 });
    expect(heuristic.provenOptimal).toBe(false);
    expect(heuristic.plan.total).toBeGreaterThanOrEqual(result.plan.total);
  });
});

function bruteForce(requests: BasketOptimizerRequest<Option>[], rules: BasketOptimizerStoreRule[], maxStores: number) {
  const byStore = new Map(rules.map(rule => [rule.store, rule]));
  let best: { covered: number; total: number } | null = null;
  const choices = requests.map(request => [null, ...request.options] as Array<Option | null>);
  const walk = (index: number, picked: Array<Option | null>) => {
    if (index === requests.length) {
      const subtotals = new Map<string, number>();
      for (const option of picked) if (option) subtotals.set(option.store, (subtotals.get(option.store) ?? 0) + option.lineTotal);
      if (subtotals.size > maxStores) return;
      let total = 0;
      for (const [store, subtotal] of subtotals) {
        const rule = byStore.get(store);
        if (rule?.minimumOrder && subtotal + 0.5 < rule.minimumOrder) return;
        const free = rule?.freeDeliveryFrom !== undefined && subtotal + 0.5 >= rule.freeDeliveryFrom;
        total += subtotal + (free ? 0 : rule?.deliveryFee ?? 0);
      }
      const covered = picked.filter(Boolean).length;
      if (covered === 0) return;
      if (!best || covered > best.covered || (covered === best.covered && total < best.total)) best = { covered, total };
      return;
    }
    for (const choice of choices[index]) walk(index + 1, [...picked, choice]);
  };
  walk(0, []);
  return best as { covered: number; total: number } | null;
}

describe('palabras a evitar', () => {
  it('excluye lo que menciona el ingrediente, no lo que lo niega', () => {
    expect(mentionsAvoided('Yogur batido frutilla con azúcar 1 kg', ['azúcar'])).toBe(true);
    expect(mentionsAvoided('Yogur sin azúcar añadida 1 kg', ['sin azúcar añadida'])).toBe(false);
    expect(mentionsAvoided('Néctar durazno azúcar 1,5 L', ['sin azúcar añadida'])).toBe(true);
    expect(mentionsAvoided('Leche entera sin lactosa 1 L', ['lactosa'])).toBe(false);
    expect(mentionsAvoided('Leche entera 1 L', ['lactosa'])).toBe(false);
    expect(mentionsAvoided('Galletas azucaradas', ['azúcar'])).toBe(true);
    expect(mentionsAvoided('Arroz grado 2', ['azúcar'])).toBe(false);
  });
});
