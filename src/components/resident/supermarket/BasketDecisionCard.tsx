'use client';

import { useState, type FormEvent } from 'react';
import { compareBasketDecisions, parseBasketDecisionAmount } from '@/lib/supermarket/basketDecision';
import type { BasketDecisionProps, BasketDecisionResult } from '@/lib/types';

function money(value: number) {
  return `$${Math.round(value).toLocaleString('es-CL')}`;
}

export function BasketDecisionCard({ requested, baskets, sources }: BasketDecisionProps) {
  const [delivery, setDelivery] = useState<Record<string, string>>({});
  const [budget, setBudget] = useState('');
  const [result, setResult] = useState<BasketDecisionResult | null>(null);
  const [error, setError] = useState('');
  const stores = baskets.filter(basket => basket.items.length > 0
    && sources.some(source => source.store === basket.store && source.status === 'ok'));

  function clearResult() {
    setResult(null);
    setError('');
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fees = stores.map(({ store }) => [store, parseBasketDecisionAmount(delivery[store] ?? '')] as const);
    const limit = parseBasketDecisionAmount(budget);
    if (fees.some(([store, fee]) => delivery[store]?.trim() && fee === undefined)
      || (budget.trim() && (limit === undefined || limit === 0))) {
      setResult(null);
      setError('Ingresa montos en pesos enteros y un presupuesto mayor a $0.');
      return;
    }
    setError('');
    const checkedAt = event.timeStamp > 1e12 ? event.timeStamp : performance.timeOrigin + event.timeStamp;
    setResult(compareBasketDecisions({
      requested, baskets, sources, deliveryByStore: Object.fromEntries(fees), budget: limit, now: checkedAt,
    }));
  }

  if (stores.length === 0) return null;
  return (
    <details className="rounded-2xl border p-5 md:p-6" style={{ borderColor: 'var(--cc-line)', background: 'var(--cc-paper)' }}>
      <summary className="cursor-pointer font-bold cc-text-primary">¿Un solo pedido o repartir la compra?</summary>
      <p className="mt-2 text-sm cc-text-secondary">
        Compara hasta dos pedidos para tu lista. Si sabes cuánto cobra cada tienda por enviar a tu dirección, agrega el despacho.
      </p>
      <form className="mt-4" onSubmit={handleSubmit}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {stores.map(({ store }) => (
            <label key={store} className="grid gap-1 text-xs font-semibold cc-text-secondary">
              Despacho {store}
              <input type="text" inputMode="numeric" maxLength={11} value={delivery[store] ?? ''}
                placeholder="Sin dato" className="w-full rounded-lg border bg-transparent px-2 py-2 text-sm cc-text-primary"
                style={{ borderColor: 'var(--cc-line)' }}
                onChange={event => { setDelivery({ ...delivery, [store]: event.target.value }); clearResult(); }} />
            </label>
          ))}
          <label className="grid gap-1 text-xs font-semibold cc-text-secondary">
            Presupuesto total (opcional)
            <input type="text" inputMode="numeric" maxLength={11} value={budget}
              placeholder="Sin límite" className="w-full rounded-lg border bg-transparent px-2 py-2 text-sm cc-text-primary"
              style={{ borderColor: 'var(--cc-line)' }}
              onChange={event => { setBudget(event.target.value); clearResult(); }} />
          </label>
        </div>
        <p className="mt-2 text-xs cc-text-secondary">Escribe 0 solo si el despacho es gratis. Con despacho, se incluyen solo las tiendas con un monto ingresado.</p>
        <button type="submit" className="mt-3 rounded-lg border px-3 py-2 text-sm font-bold cc-text-primary"
          style={{ borderColor: 'var(--cc-line)' }}>Comparar formas de compra</button>
      </form>

      <div className="mt-4" role="status">
        {error && <p className="text-sm cc-text-primary">{error}</p>}
        {result?.status === 'incomplete' && (
          <p className="text-sm cc-text-secondary">
            No hay una canasta completa con precios recientes y los mínimos de compra conocidos.
            {result.mode === 'with_delivery' ? ' Prueba ingresando el despacho de más tiendas.' : ''}
          </p>
        )}
        {result?.status === 'needs_delivery' && (
          <p className="text-sm cc-text-secondary">Agrega el despacho para saber si la lista cabe en tu presupuesto.</p>
        )}
        {result?.status === 'over_budget' && (
          <p className="text-sm cc-text-secondary">No encontramos una compra completa dentro del presupuesto con los despachos ingresados.</p>
        )}
        {result?.status === 'ready' && (
          <>
            <p className="text-xs cc-text-secondary">
              {result.mode === 'with_delivery'
                ? 'Estimación con precios de catálogo y los despachos que ingresaste.'
                : 'Solo compara productos. Sin despacho no se puede saber qué opción cuesta menos en total.'}
              {' '}No incluye descuentos por combinar productos distintos. Confirma stock, mínimo y precio final en cada tienda.
            </p>
            <p className="mt-1 text-xs cc-text-secondary">Tiendas incluidas: {result.comparedStores.join(', ')}.</p>
            {!result.provenOptimal && <p className="mt-1 text-xs cc-text-secondary">La búsqueda es aproximada para esta lista.</p>}
            {!result.simpler && result.cheapest.stores.length > 1 && (
              <p className="mt-1 text-xs cc-text-secondary">No encontramos una opción de un solo pedido con estas condiciones.</p>
            )}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {[result.cheapest, ...(result.simpler ? [result.simpler] : [])].map((plan, index) => (
                <article key={index} className="rounded-xl border p-3" style={{ borderColor: 'var(--cc-line)' }}>
                  <h3 className="text-sm font-bold cc-text-primary">
                    {index === 1 ? 'Menos pedidos' : result.mode === 'subtotal' ? 'Menor subtotal encontrado' : 'Menor total encontrado'}
                  </h3>
                  <p className="mt-1 text-sm cc-text-primary">
                    {money(plan.total)} estimados · {plan.stores.length} {plan.stores.length === 1 ? 'pedido' : 'pedidos'}
                  </p>
                  {result.mode === 'with_delivery' && (
                    <p className="text-xs cc-text-secondary">{money(plan.itemsTotal)} en productos + {money(plan.deliveryTotal)} en despacho</p>
                  )}
                  {index === 1 && result.mode === 'with_delivery' && (
                    <p className="mt-1 text-xs cc-text-secondary">
                      Un pedido menos por {money(plan.total - result.cheapest.total)} más, según esta estimación.
                    </p>
                  )}
                  <ul className="mt-2 space-y-1 text-xs cc-text-secondary">
                    {plan.stores.map(store => (
                      <li key={store.store}>
                        <strong className="cc-text-primary">{store.store}:</strong>{' '}
                        {store.items.map(item => item.name).join(', ')}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
