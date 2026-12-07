'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  compareBasketDecisions, describeBasketDecisionRevision, parseBasketDecisionAmount, sameBasketDecisionRequests,
} from '@/lib/supermarket/basketDecision';
import type { BasketDecisionProps, BasketDecisionResult, BasketDecisionRevision, BasketDecisionSnapshot } from '@/lib/types';

function money(value: number) {
  return `$${Math.round(value).toLocaleString('es-CL')}`;
}

export function BasketDecisionCard({ requested, baskets, sources, reloadComparison }: BasketDecisionProps) {
  const [snapshot, setSnapshot] = useState<BasketDecisionSnapshot>({ requested, baskets, sources });
  const [delivery, setDelivery] = useState<Record<string, string>>({});
  const [budget, setBudget] = useState('');
  const [result, setResult] = useState<BasketDecisionResult | null>(null);
  const [previous, setPrevious] = useState<BasketDecisionResult | null>(null);
  const [revision, setRevision] = useState<BasketDecisionRevision | null>(null);
  const [checked, setChecked] = useState(false);
  const [checking, setChecking] = useState(false);
  const [mustRecheck, setMustRecheck] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  const activeStores = new Set(snapshot.baskets.filter(basket => basket.items.length > 0
    && snapshot.sources.some(source => source.store === basket.store && source.status === 'ok'))
    .map(basket => basket.store));
  // Conserva un despacho ingresado aunque esa tienda ya no tenga una opción:
  // se puede editar o borrar y no se convierte silenciosamente en cero.
  const stores = [...new Set([...activeStores, ...Object.keys(delivery).filter(store => delivery[store].trim())])];

  function clearResult() {
    setResult(null);
    setRevision(null);
    setChecked(false);
    setError('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const fees = stores.map(store => [store, parseBasketDecisionAmount(delivery[store] ?? '')] as const);
    const limit = parseBasketDecisionAmount(budget);
    if (fees.some(([store, fee]) => delivery[store]?.trim() && fee === undefined)
      || (budget.trim() && (limit === undefined || limit === 0))) {
      clearResult();
      setError('Ingresa montos en pesos enteros y un presupuesto mayor a $0.');
      return;
    }
    clearResult();
    const verify = previous !== null || mustRecheck;
    let input = snapshot;
    if (verify) {
      const controller = new AbortController();
      inFlight.current = controller;
      setChecking(true);
      setMustRecheck(true);
      try {
        input = await reloadComparison(controller.signal);
        if (controller.signal.aborted) return;
        if (!sameBasketDecisionRequests(requested, input.requested)) throw new Error('La lista cambió.');
        setSnapshot(input);
      } catch {
        if (!controller.signal.aborted) {
          setError('No pude revisar los datos actuales. El plan anterior no se puede tomar como válido. Intenta de nuevo.');
        }
        return;
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
        if (!controller.signal.aborted) setChecking(false);
      }
    }

    const next = compareBasketDecisions({
      ...input, deliveryByStore: Object.fromEntries(fees), budget: limit, now: Date.now(),
    });
    setResult(next);
    setRevision(describeBasketDecisionRevision(previous, next));
    setPrevious(next);
    setChecked(verify);
    setMustRecheck(false);
  }

  if (!stores.length && !previous && !mustRecheck) return null;
  return (
    <details className="rounded-2xl border p-5 md:p-6" style={{ borderColor: 'var(--cc-line)', background: 'var(--cc-paper)' }}>
      <summary className="cursor-pointer font-bold cc-text-primary">¿Un solo pedido o repartir la compra?</summary>
      <p className="mt-2 text-sm cc-text-secondary">
        Compara hasta dos pedidos para tu lista. Si sabes cuánto cobra cada tienda por enviar a tu dirección, agrega el despacho.
      </p>
      <form className="mt-4" onSubmit={handleSubmit}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {stores.map(store => (
            <label key={store} className="grid gap-1 text-xs font-semibold cc-text-secondary">
              Despacho {store}{!activeStores.has(store) ? ' (sin cotización)' : ''}
              <input disabled={checking} type="text" inputMode="numeric" maxLength={11} value={delivery[store] ?? ''}
                placeholder="Sin dato" className="w-full rounded-lg border bg-transparent px-2 py-2 text-sm cc-text-primary"
                style={{ borderColor: 'var(--cc-line)' }}
                onChange={event => { setDelivery({ ...delivery, [store]: event.target.value }); clearResult(); }} />
            </label>
          ))}
          <label className="grid gap-1 text-xs font-semibold cc-text-secondary">
            Presupuesto total (opcional)
            <input disabled={checking} type="text" inputMode="numeric" maxLength={11} value={budget}
              placeholder="Sin límite" className="w-full rounded-lg border bg-transparent px-2 py-2 text-sm cc-text-primary"
              style={{ borderColor: 'var(--cc-line)' }}
              onChange={event => { setBudget(event.target.value); clearResult(); }} />
          </label>
        </div>
        <p className="mt-2 text-xs cc-text-secondary">Escribe 0 solo si el despacho es gratis. Con despacho, se incluyen solo las tiendas con un monto ingresado.</p>
        <button type="submit" disabled={checking} className="mt-3 rounded-lg border px-3 py-2 text-sm font-bold cc-text-primary disabled:opacity-60"
          style={{ borderColor: 'var(--cc-line)' }}>
          {checking ? 'Revisando datos del catálogo…' : previous || mustRecheck ? 'Verificar y recalcular' : 'Comparar formas de compra'}
        </button>
      </form>

      <div className="mt-4" role="status">
        {checking && <p className="text-sm cc-text-secondary">El plan anterior está en revisión.</p>}
        {error && <p className="text-sm cc-text-primary">{error}</p>}
        {checked && revision?.status === 'changed' && (
          <p className="text-sm font-semibold cc-text-primary">
            Encontramos un plan distinto.
            {revision.beforeTotal !== undefined && revision.beforeTotal !== revision.afterTotal
              ? ` De ${money(revision.beforeTotal)} a ${money(revision.afterTotal)} estimados.` : ''}
            {revision.ordersChanged ? ' Cambió el número de pedidos.' : ''}
          </p>
        )}
        {checked && result?.status === 'ready' && revision?.status === 'unchanged' && (
          <p className="text-sm cc-text-secondary">Con los datos consultados, el plan no cambió.</p>
        )}
        {checked && revision?.status === 'restored' && (
          <p className="text-sm font-semibold cc-text-primary">Ahora encontramos un plan completo.</p>
        )}
        {checked && revision?.status === 'unavailable' && (
          <p className="text-sm font-semibold cc-text-primary">El plan anterior dejó de cumplir las condiciones.</p>
        )}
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
                ? 'Estimación con precios de catálogo y los despachos que ingresaste. Si una tarifa cambió, edítala y vuelve a verificar.'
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
