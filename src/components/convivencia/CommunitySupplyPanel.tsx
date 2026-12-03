'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleDollarSign,
  ExternalLink,
  Loader2,
  LockKeyhole,
  PackagePlus,
  RefreshCw,
  Share2,
  Receipt,
  Users,
} from 'lucide-react';
import { SupermarketCartService, SupermarketGroupService } from '@/lib/api';
import {
  MAX_SHOPPING_LIST_CHARS,
  MAX_SHOPPING_LIST_ITEMS,
  groupItemsForCart,
  groupOrderStillActive,
} from '@/lib/supermarket/groupDomain';
import type { SupermarketGroupComparison, SupermarketGroupOrder, SupermarketSimulationResult } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { RemoteCartButton } from '@/components/resident/supermarket/RemoteCartButton';
import { useToast } from '@/components/ui/Toast';

function plusDays(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function money(value: number) {
  return `$${value.toLocaleString('es-CL')}`;
}

export function CommunitySupplyPanel() {
  const { toast } = useToast();
  const [orders, setOrders] = useState<SupermarketGroupOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [closesAt, setClosesAt] = useState(plusDays(4));
  const [shoppingList, setShoppingList] = useState('');
  const [contributions, setContributions] = useState<Record<string, string>>({});
  const [comparisons, setComparisons] = useState<Record<string, SupermarketGroupComparison[]>>({});
  const [quotes, setQuotes] = useState<Record<string, SupermarketSimulationResult>>({});
  const [paidTotals, setPaidTotals] = useState<Record<string, string>>({});

  const createInFlight = useRef(false);
  const refresh = async () => {
    setLoading(true);
    try {
      setOrders(await SupermarketGroupService.list());
    } catch (error) {
      toast({
        title: 'No se pudo cargar la compra comunitaria',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (loading || typeof window === 'undefined') return;
    const orderId = new URLSearchParams(window.location.search).get('order');
    if (!orderId) return;
    window.requestAnimationFrame(() => {
      document.getElementById(`group-order-${orderId}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  }, [loading, orders]);

  const visibleOrders = useMemo(
    () => orders.filter(groupOrderStillActive),
    [orders],
  );

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (createInFlight.current) return;
    createInFlight.current = true;
    setBusy('create');
    try {
      const order = await SupermarketGroupService.create({
        title,
        closesAt,
        shoppingList,
        requestId: crypto.randomUUID(),
      });
      setOrders(previous => [order, ...previous]);
      setTitle('');
      setShoppingList('');
      toast({
        title: 'Compra enviada a validación',
        description: 'Administración confirmará al coordinador antes de que otras personas puedan aportar.',
        variant: 'success',
      });
    } catch (error) {
      toast({
        title: 'No se pudo crear',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      createInFlight.current = false;
      setBusy(null);
    }
  };

  const join = async (orderId: string) => {
    setBusy(`join:${orderId}`);
    try {
      const order = await SupermarketGroupService.join(orderId, contributions[orderId] || '');
      setOrders(previous => previous.map(item => item.id === order.id ? order : item));
      setContributions(previous => ({ ...previous, [orderId]: '' }));
      toast({
        title: 'Tu parte quedó guardada',
        description: 'CoCo sumará tus cantidades a la lista común y calculará lo que te corresponde.',
        variant: 'success',
      });
    } catch (error) {
      toast({
        title: 'No se pudo guardar tu parte',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const compare = async (orderId: string) => {
    setBusy(`compare:${orderId}`);
    try {
      const result = await SupermarketGroupService.compare(orderId);
      setComparisons(previous => ({ ...previous, [orderId]: result }));
      if (!result.some(item => item.complete)) {
        toast({
          title: 'Comparación incompleta',
          description: 'Todavía no hay una tienda con precio vigente para todos los productos.',
        });
      }
    } catch (error) {
      toast({
        title: 'No se pudo comparar',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const lock = async (orderId: string, store?: string) => {
    setBusy(`lock:${orderId}`);
    try {
      const order = await SupermarketGroupService.lock(orderId, store);
      setOrders(previous => previous.map(item => item.id === order.id ? order : item));
      toast({
        title: 'Compra cerrada',
        description: `Canasta en ${order.selectedStore} por ${money(order.selectedTotal || 0)}. Abre el carro y, al pagar, registra el total de la boleta.`,
        variant: 'success',
      });
    } catch (error) {
      toast({
        title: 'No se pudo preparar',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  // Mismo cálculo que la compra individual: lo que la tienda cobraría hoy por esta canasta.
  const quoteRealTotal = async (order: SupermarketGroupOrder) => {
    if (!order.selectedStore) return;
    setBusy(`quote:${order.id}`);
    try {
      const result = await SupermarketCartService.quoteRealTotal(
        order.selectedStore,
        order.selectedItems.map(item => ({ sku: item.sku || '', quantity: item.quantity })),
      );
      setQuotes(previous => ({ ...previous, [order.id]: result }));
      if (result.complete && result.total) {
        const total = result.total;
        setPaidTotals(previous => ({ ...previous, [order.id]: previous[order.id] || String(total) }));
      }
    } finally {
      setBusy(null);
    }
  };

  const recordPurchase = async (order: SupermarketGroupOrder) => {
    const raw = paidTotals[order.id] ?? (order.finalTotal ? String(order.finalTotal) : '');
    const total = Number(raw.replace(/[^0-9]/g, ''));
    setBusy(`record:${order.id}`);
    try {
      const updated = await SupermarketGroupService.recordPurchase(order.id, total);
      setOrders(previous => previous.map(item => item.id === updated.id ? updated : item));
      toast({
        title: 'Total registrado',
        description: `El reparto ahora suma ${money(updated.finalTotal || total)}, lo que se pagó en ${updated.selectedStore}.`,
        variant: 'success',
      });
    } catch (error) {
      toast({
        title: 'No se pudo registrar el total',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const settlePayment = async (orderId: string, memberUserId: string, paid: boolean) => {
    setBusy(`settle:${orderId}:${memberUserId}`);
    try {
      const order = await SupermarketGroupService.settle(orderId, memberUserId, paid);
      setOrders(previous => previous.map(item => item.id === order.id ? order : item));
    } catch (error) {
      toast({
        title: 'No se pudo registrar el pago',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const share = async (order: SupermarketGroupOrder) => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/convivencia?lane=abasto&order=${order.id}`;
    const text = `Súmate a “${order.title}” en Convive Connect. Abre el enlace y agrega tu lista: ${url}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: order.title, text, url });
      } else {
        await navigator.clipboard.writeText(text);
        toast({
          title: 'Enlace copiado',
          description: 'Pégalo en el chat de la comunidad o envíalo por WhatsApp.',
          variant: 'success',
        });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      toast({
        title: 'No se pudo compartir',
        description: 'Copia la dirección de esta página y envíala a tus vecinos.',
        variant: 'destructive',
      });
    }
  };

  return (
    <section className="rounded-2xl border p-5 md:p-7" style={{ borderColor: 'var(--cc-line)', background: 'var(--cc-paper)' }}>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em]" style={{ color: 'var(--cc-copper)' }}>
            <Users className="h-4 w-4" /> Abasto comunitario
          </div>
          <h2 className="mt-2 text-2xl font-bold cc-text-primary">Compra en comunidad: una lista, un pedido y un reparto claro</h2>
          <p className="mt-2 max-w-3xl text-sm cc-text-secondary">
            Crea la compra, comparte el enlace con personas de tu comunidad y cada una agrega lo suyo.
            CoCo consolida cantidades, compara supermercados y mayoristas, y calcula cuánto paga cada participante al organizador.
          </p>
        </div>
        <Button onClick={() => void refresh()} disabled={loading} variant="outline">
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Actualizar
        </Button>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        {[
          ['1', 'Crea y comparte', 'El enlace abre esta compra directamente.'],
          ['2', 'Cada persona agrega', 'Queda registrado quién pidió cada cantidad.'],
          ['3', 'CoCo reparte', 'El costo se asigna según los productos de cada persona.'],
        ].map(([step, heading, detail]) => (
          <div key={step} className="rounded-xl border p-3" style={{ borderColor: 'var(--cc-line)', background: 'var(--cc-paper-warm)' }}>
            <p className="text-xs font-bold" style={{ color: 'var(--cc-copper)' }}>PASO {step}</p>
            <p className="mt-1 text-sm font-bold cc-text-primary">{heading}</p>
            <p className="mt-1 text-xs cc-text-secondary">{detail}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[0.75fr_1.25fr]">
        <form onSubmit={create} className="space-y-3 rounded-xl border p-4" style={{ borderColor: 'var(--cc-line)', background: 'var(--cc-paper-warm)' }}>
          <h3 className="font-bold cc-text-primary">Crear una nueva compra</h3>
          <label className="block text-xs font-semibold cc-text-secondary">
            Nombre
            <input className="input-premium mt-1 h-11 w-full" value={title} onChange={event => setTitle(event.target.value)} placeholder="Ej. Compra mensual Torre A" maxLength={120} />
          </label>
          <label className="block text-xs font-semibold cc-text-secondary">
            Fecha límite para sumarse
            <input className="input-premium mt-1 h-11 w-full" type="date" min={plusDays(0)} value={closesAt} onChange={event => setClosesAt(event.target.value)} />
          </label>
          <label className="block text-xs font-semibold cc-text-secondary">
            Tu lista inicial
            <textarea
              className="input-premium mt-1 min-h-28 w-full p-3"
              value={shoppingList}
              onChange={event => setShoppingList(event.target.value)}
              placeholder={'2 arroz\nleche x 6\naceite'}
              maxLength={MAX_SHOPPING_LIST_CHARS}
            />
          </label>
          <p className="text-xs cc-text-tertiary">
            Hasta {MAX_SHOPPING_LIST_ITEMS} productos. Si no indicas cantidad, CoCo usa 1. La marca es opcional.
          </p>
          <Button type="submit" disabled={busy === 'create'} className="w-full">
            {busy === 'create' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackagePlus className="mr-2 h-4 w-4" />}
            Crear compra
          </Button>
        </form>

        <div className="space-y-4">
          {loading && (
            <div className="rounded-xl border p-8 text-center cc-text-secondary" style={{ borderColor: 'var(--cc-line)' }}>
              <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" /> Cargando compras reales…
            </div>
          )}
          {!loading && visibleOrders.length === 0 && (
            <div className="rounded-xl border p-8 text-center cc-text-secondary" style={{ borderColor: 'var(--cc-line)' }}>
              Todavía no hay compras abiertas o preparadas en tu comunidad.
            </div>
          )}
          {visibleOrders.map(order => {
            const aggregate = new Map<string, number>();
            order.items.forEach(item => aggregate.set(
              item.requestedTerm,
              (aggregate.get(item.requestedTerm) || 0) + item.quantity,
            ));
            const orderComparisons = comparisons[order.id] || [];
            const prepared = order.status === 'locked' || order.status === 'completed';
            const purchased = order.status === 'completed';
            const completeOptions = orderComparisons
              .filter(item => item.complete)
              .sort((left, right) => left.subtotal - right.subtotal);
            const best = prepared ? undefined : completeOptions[0] || orderComparisons[0];
            const cartItems = prepared ? groupItemsForCart(order.selectedItems) : [];
            const canQuote = prepared && cartItems.length > 0 && cartItems.every(item => item.sku);
            const quote = quotes[order.id];
            const paidInput = paidTotals[order.id] ?? (order.finalTotal ? String(order.finalTotal) : '');
            const selectedItems = prepared ? order.selectedItems : best?.items || [];
            const selectedStore = prepared ? order.selectedStore : best?.store;
            const retailerUrl = prepared ? order.retailerUrl : best?.retailerUrl;

            return (
              <article
                id={`group-order-${order.id}`}
                key={order.id}
                className="rounded-xl border p-4 scroll-mt-24"
                style={{ borderColor: 'var(--cc-line)' }}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-bold cc-text-primary">{order.title}</h3>
                    <p className="text-xs cc-text-tertiary">
                      Cierra {new Date(`${order.closesAt}T12:00:00`).toLocaleDateString('es-CL')}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className="rounded-full px-3 py-2 text-xs font-bold" style={{ background: 'var(--cc-paper-warm)', color: 'var(--cc-text-secondary)' }}>
                      {order.governanceStatus === 'approved' ? `Validada · coordina ${order.coordinatorName || 'organizador'}` : 'Pendiente de validación'}
                    </span>
                    <Button variant="outline" className="h-9 px-3" onClick={() => void share(order)}>
                      <Share2 className="mr-2 h-4 w-4" /> Invitar
                    </Button>
                    <span className="rounded-full px-3 py-2 text-xs font-bold" style={{ background: 'var(--cc-copper-tint)', color: 'var(--cc-copper)' }}>
                      {purchased ? 'Compra pagada' : prepared ? 'Compra cerrada' : `${order.items.length} aportes`}
                    </span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {order.members.map(member => (
                    <span key={member.userId} className="rounded-full border px-3 py-1 text-xs cc-text-secondary" style={{ borderColor: 'var(--cc-line)' }}>
                      {member.name}
                    </span>
                  ))}
                  {order.members.length === 0 && <span className="text-xs cc-text-tertiary">Aún no se suma nadie.</span>}
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {[...aggregate.entries()].map(([term, quantity]) => (
                    <span key={term} className="rounded-full border px-3 py-1 text-xs cc-text-secondary" style={{ borderColor: 'var(--cc-line)' }}>
                      {term}: {quantity}
                    </span>
                  ))}
                </div>

                {!prepared && (
                  <div className="mt-4 rounded-xl border p-3" style={{ borderColor: 'var(--cc-line)', background: 'var(--cc-paper-warm)' }}>
                    <label className="text-xs font-bold cc-text-secondary" htmlFor={`contribution-${order.id}`}>
                      Agrega tu parte
                    </label>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <input
                        id={`contribution-${order.id}`}
                        className="input-premium h-10 flex-1"
                        value={contributions[order.id] || ''}
                        onChange={event => setContributions(previous => ({ ...previous, [order.id]: event.target.value }))}
                        placeholder="2 arroz, leche x 4, detergente"
                      />
                      <Button onClick={() => void join(order.id)} disabled={order.governanceStatus !== 'approved' || busy === `join:${order.id}`}>Guardar mi parte</Button>
                      <Button variant="outline" onClick={() => void compare(order.id)} disabled={order.governanceStatus !== 'approved' || busy === `compare:${order.id}`}>Ver precios</Button>
                    </div>
                  </div>
                )}

                {(best || prepared) && (
                  <div className="mt-4 rounded-xl border p-3" style={{ borderColor: prepared || best?.complete ? 'var(--cc-sage)' : 'var(--cc-line)', background: 'var(--cc-paper-warm)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold uppercase cc-text-tertiary">
                          {purchased ? 'Pagado en el supermercado' : prepared ? 'Canasta elegida' : best?.channelType === 'wholesale' ? 'Mejor opción mayorista' : 'Mejor opción disponible'}
                        </p>
                        <p className="font-bold cc-text-primary">
                          {selectedStore} · {money(purchased ? order.finalTotal || 0 : prepared ? order.selectedTotal || 0 : best?.subtotal || 0)}
                        </p>
                        {purchased && order.selectedTotal ? (
                          <p className="text-xs cc-text-tertiary">Estimado al cerrar: {money(order.selectedTotal)}</p>
                        ) : null}
                      </div>
                      {retailerUrl && (
                        <a href={retailerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-bold" style={{ color: 'var(--cc-copper)' }}>
                          Ir al comercio <ExternalLink className="h-4 w-4" />
                        </a>
                      )}
                    </div>
                    {best && !best.complete && (
                      <p className="mt-2 text-xs cc-text-tertiary">Faltan: {best.missingTerms.join(', ')}</p>
                    )}

                    {!prepared && order.canManage && completeOptions.length > 0 && (
                      <div className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: 'var(--cc-line)' }}>
                        <p className="text-xs font-bold uppercase cc-text-tertiary">Elige dónde comprar</p>
                        {completeOptions.map(option => (
                          <div key={option.store} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2" style={{ borderColor: 'var(--cc-line)' }}>
                            <p className="text-sm cc-text-primary">
                              <span className="font-semibold">{option.store}</span> · {money(option.subtotal)}
                              {option.channelType === 'wholesale' ? ' · mayorista' : ''}
                            </p>
                            <Button variant="outline" className="h-8 px-3 text-xs" onClick={() => void lock(order.id, option.store)} disabled={busy === `lock:${order.id}`}>
                              <LockKeyhole className="mr-1 h-3.5 w-3.5" /> Cerrar aquí
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}

                    {prepared && order.canManage && selectedStore && (
                      <div className="mt-3 space-y-3 border-t pt-3" style={{ borderColor: 'var(--cc-line)' }}>
                        <p className="text-xs font-bold uppercase cc-text-tertiary">Comprar en {selectedStore}</p>
                        {!purchased && (
                          <div className="flex flex-wrap items-center gap-2">
                            <RemoteCartButton store={selectedStore} items={cartItems} complete />
                            {canQuote && (
                              <Button variant="outline" className="h-9 px-3 text-xs" onClick={() => void quoteRealTotal(order)} disabled={busy === `quote:${order.id}`}>
                                {busy === `quote:${order.id}` ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
                                Ver total real en la tienda
                              </Button>
                            )}
                          </div>
                        )}
                        {quote && (
                          <p className="text-xs cc-text-secondary">
                            {!quote.supported
                              ? `${selectedStore} no publica el total antes de pagar: usa el de la boleta.`
                              : quote.complete && quote.total
                                ? `La tienda cobraría hoy ${money(quote.total)}${quote.minimumOrder ? ` (pedido mínimo ${money(quote.minimumOrder)})` : ''}.`
                                : quote.reason || 'La tienda no confirmó todos los productos.'}
                          </p>
                        )}
                        <form
                          className="flex flex-col gap-2 sm:flex-row sm:items-center"
                          onSubmit={event => { event.preventDefault(); void recordPurchase(order); }}
                        >
                          <label className="sr-only" htmlFor={`paid-total-${order.id}`}>Total pagado</label>
                          <input
                            id={`paid-total-${order.id}`}
                            className="input-premium h-10 flex-1"
                            inputMode="numeric"
                            value={paidInput}
                            onChange={event => setPaidTotals(previous => ({ ...previous, [order.id]: event.target.value }))}
                            placeholder="Total de la boleta, ej. 84590"
                          />
                          <Button type="submit" className="h-10" disabled={busy === `record:${order.id}` || !paidInput.trim()}>
                            <Receipt className="mr-2 h-4 w-4" /> {purchased ? 'Corregir total' : 'Registrar lo pagado'}
                          </Button>
                        </form>
                        <p className="text-xs cc-text-tertiary">
                          Con el total de la boleta, cada vecino paga su parte de lo que realmente costó, no del precio estimado.
                        </p>
                      </div>
                    )}

                    {prepared && order.settlements.length > 0 && (
                      <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--cc-line)' }}>
                        <div className="flex items-center gap-2">
                          <CircleDollarSign className="h-4 w-4" style={{ color: 'var(--cc-copper)' }} />
                          <p className="text-xs font-bold uppercase cc-text-tertiary">Quién paga cuánto</p>
                        </div>
                        {(() => {
                          // Lo primero que necesita saber el organizador es cuanto
                          // le falta por recibir, no la lista completa.
                          const pendientes = order.settlements.filter(s => !s.isOrganizer && !s.paidAt);
                          const porCobrar = pendientes.reduce((sum, s) => sum + s.amount, 0);
                          return pendientes.length > 0 ? (
                            <p className="mt-2 text-sm font-bold" style={{ color: 'var(--cc-amber)' }}>
                              Faltan {pendientes.length} {pendientes.length === 1 ? 'pago' : 'pagos'} · {money(porCobrar)}
                            </p>
                          ) : (
                            <p className="mt-2 text-sm font-bold" style={{ color: 'var(--cc-sage)' }}>
                              Todos pagaron.
                            </p>
                          );
                        })()}
                        <div className="mt-2 space-y-2">
                          {order.settlements.map(settlement => (
                            <div key={settlement.userId} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2" style={{ borderColor: 'var(--cc-line)' }}>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold cc-text-primary">{settlement.memberName}</p>
                                <p className="text-xs cc-text-tertiary">
                                  {settlement.isOrganizer
                                    ? 'Parte del organizador'
                                    : settlement.paidAt
                                      ? `Pagó a ${settlement.payeeName}`
                                      : `Debe pagar a ${settlement.payeeName}`}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span
                                  className="font-bold"
                                  style={{ color: settlement.paidAt ? 'var(--cc-sage)' : 'var(--cc-text-primary)' }}
                                >
                                  {money(settlement.amount)}
                                </span>
                                {order.canManage && !settlement.isOrganizer ? (
                                  <button
                                    type="button"
                                    onClick={() => void settlePayment(order.id, settlement.userId, !settlement.paidAt)}
                                    disabled={busy === `settle:${order.id}:${settlement.userId}`}
                                    className="rounded-lg border px-2 py-1 text-[11px] font-bold cc-text-secondary disabled:opacity-50"
                                    style={{ borderColor: 'var(--cc-line)' }}
                                  >
                                    {settlement.paidAt ? 'Deshacer' : 'Recibí'}
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                        <p className="mt-2 text-xs cc-text-tertiary">
                          El dinero se transfiere fuera de Convive Connect. Aquí solo queda la cuenta:
                          {order.canManage
                            ? ' marca “Recibí” cuando el pago llegue.'
                            : ' quien organizó marca cada pago cuando lo recibe.'}
                        </p>
                      </div>
                    )}

                    {prepared && selectedItems.length > 0 && (
                      <div className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: 'var(--cc-line)' }}>
                        <p className="text-xs font-bold uppercase cc-text-tertiary">Productos listos para abrir</p>
                        {selectedItems.map(item => (
                          <div key={`${item.requestedTerm}-${item.productUrl || item.name}`} className="flex flex-col justify-between gap-2 rounded-lg border px-3 py-2 sm:flex-row sm:items-center" style={{ borderColor: 'var(--cc-line)' }}>
                            <div>
                              <p className="text-sm font-semibold cc-text-primary">{item.name}</p>
                              <p className="text-xs cc-text-tertiary">
                                Solicitaron {item.requestedQuantity}; comprar {item.quantity} {item.packUnits > 1 ? `pack(s) de ${item.packUnits}` : 'unidad(es)'} · {money(item.lineTotal)}
                              </p>
                            </div>
                            {item.productUrl ? (
                              <a href={item.productUrl} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-sm font-bold" style={{ color: 'var(--cc-copper)' }}>
                                Abrir producto <ExternalLink className="h-4 w-4" />
                              </a>
                            ) : (
                              <span className="text-xs cc-text-tertiary">Sin enlace público</span>
                            )}
                          </div>
                        ))}
                        <p className="text-xs cc-text-tertiary">
                          Los precios y el stock se confirman en el comercio. CoCo no compra ni paga sin una integración autorizada.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {order.canManage && !prepared && completeOptions.length === 0 && (
                  <Button className="mt-3" variant="outline" onClick={() => void lock(order.id)} disabled={busy === `lock:${order.id}`}>
                    <LockKeyhole className="mr-2 h-4 w-4" /> Cerrar con la canasta más barata
                  </Button>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
