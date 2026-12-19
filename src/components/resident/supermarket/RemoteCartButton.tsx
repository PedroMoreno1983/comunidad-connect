'use client';

import { useState } from 'react';
import { useAuth } from '@/lib/authContext';
import { liderRows, liderSearch, progressKey, readProgress } from '@/lib/supermarket/liderShopping';
import { ExternalLink, Loader2, ShoppingCart } from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { SupermarketCartService } from '@/lib/api';
import { storeSearchUrl } from '@/lib/supermarket/text';
import { productUrlForStore } from '@/lib/supermarket/productUrl';
import type {
  SupermarketCartButtonProps,
  SupermarketCartHandoffItem,
  SupermarketSearchCandidate,
} from '@/lib/types';

function handoffItems(items: SupermarketSearchCandidate[]): SupermarketCartHandoffItem[] {
  return items.map(item => ({
    id: item.id,
    name: item.name,
    requestedTerm: item.requestedTerm,
    quantity: item.quantity,
    sku: item.sku,
    offerId: item.offerId,
    salesUnit: item.salesUnit,
    productUrl: item.productUrl,
    price: item.price,
  }));
}

const ASSISTED_STORES = new Set(['Lider', 'Tottus', 'aCuenta']);

function productLabel(item: SupermarketSearchCandidate) {
  const brand = item.brand?.trim();
  return brand && !item.name.toLowerCase().includes(brand.toLowerCase()) ? item.name + ' · ' + brand : item.name;
}

function LiderShoppingList({ items, listId }: Pick<SupermarketCartButtonProps, 'items' | 'listId'>) {
  const { user } = useAuth();
  const rows = liderRows(items);
  const scope = user
    ? progressKey(user.id, user.communityId ?? '', listId ?? windowPath(), rows.map(row => row.key))
    : '';
  return <LiderChecklist key={scope || JSON.stringify(rows.map(row => row.key))} rows={rows} scope={scope} />;
}

function windowPath() {
  return typeof window === 'undefined' ? '' : window.location.pathname;
}

function LiderChecklist({ rows, scope }: { rows: ReturnType<typeof liderRows>; scope: string }) {
  const [checked, setChecked] = useState(() => scope ? readProgress(scope) : []);
  const [pendingOnly, setPendingOnly] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const done = rows.filter(row => checked.includes(row.key)).length;
  const pending = rows.length - done;
  function update(next: string[]) {
    setChecked(next);
    if (!scope) return;
    try {
      if (next.length) sessionStorage.setItem(scope, JSON.stringify(next));
      else sessionStorage.removeItem(scope);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  const [copyError, setCopyError] = useState(false);
  const { toast } = useToast();
  async function copy() {
    const lines = rows.map(({ item }) => item.quantity + ' × ' + productLabel(item));
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopyError(false);
      toast({ title: 'Lista copiada con las cantidades', variant: 'success' });
    } catch {
      setCopyError(true);
    }
  }
  return (
    <section aria-label="Compra asistida en Líder" className="w-full max-w-lg rounded-xl border p-4 text-sm cc-text-primary">
      <h3 className="font-bold">Compra asistida en Líder</h3>
      <p className="mt-1 text-xs cc-text-secondary">
        Busca en la app o en una pestaña nueva. Agrega la cantidad indicada y vuelve para marcarla.
        Revisa el carro para evitar duplicados. Las marcas son manuales y duran en esta pestaña para la misma canasta.
      </p>
      {storageError && <p role="alert">El navegador impidió guardar el avance al recargar.</p>}
      <p role="status" className="mt-3 font-semibold">{done} de {rows.length} marcados · {pending} pendientes</p>
      <progress className="w-full accent-emerald-700" aria-label="Avance de compra" value={done} max={rows.length} />
      <div className="flex flex-wrap justify-between gap-2 text-xs">
        <button type="button" className="py-2 underline" aria-pressed={pendingOnly} onClick={() => setPendingOnly(!pendingOnly)}>
          {pendingOnly ? 'Mostrar todos' : 'Solo pendientes'}
        </button>
        {done > 0 && <button type="button" className="py-2 underline" onClick={() => update([])}>Reiniciar marcas</button>}
      </div>
      {!pending && <p>Terminaste la lista. Confirma las cantidades en Líder.</p>}
      <ol className="mt-3 divide-y">
        {rows.map(({ item, key }) => {
          const marked = checked.includes(key);
          if (marked && pendingOnly) return null;
          const url = productUrlForStore('Lider', item.productUrl, item.sku);
          const label = productLabel(item);
          const search = liderSearch(label.replace(' · ', ' '));
          return (
            <li key={key} className="py-2">
              <label className="flex cursor-pointer items-center gap-2 py-1">
                <input type="checkbox" className="size-5 shrink-0 accent-emerald-700" checked={marked}
                  onChange={() => update(marked ? checked.filter(id => id !== key) : [...checked, key])} />
                <span className={marked ? 'line-through' : ''}><strong>{item.quantity} × </strong>{label}</span>
              </label>
              <div className="mt-1 flex flex-wrap gap-3 text-xs font-semibold underline">
                <a className="py-2" href={search} target="_blank" rel="noopener noreferrer" aria-label={'Buscar en Líder ' + item.name}>Buscar en Líder</a>
                {url && <a className="py-2" href={url} target="_blank" rel="noopener noreferrer" aria-label={'Abrir ficha de ' + item.name}>Abrir ficha</a>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-xs font-semibold">
        <button type="button" className="rounded-lg border px-3 py-2" onClick={copy}>Copiar lista con cantidades</button>
        <a className="underline" href="https://www.lider.cl/cart" target="_blank" rel="noopener noreferrer">Revisar carro web en Líder</a>
        <a className="underline" href="https://www.lider.cl/carrito-listo" target="_blank" rel="noopener noreferrer">Carrito Listo (solo app, sugerencias de Líder)</a>
      </div>
      {copyError && <p role="alert">No se pudo copiar. Selecciona el texto de la lista para copiarlo manualmente.</p>}
    </section>
  );
}

function retailerName(store: string): string {
  return store === 'Lider' ? 'Líder' : store;
}

export function RemoteCartButton({ store, items, complete, listId }: SupermarketCartButtonProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const partial = complete === false;
  const [manualOpen, setManualOpen] = useState(false);
  const [lastBasket, setLastBasket] = useState('');
  const basket = JSON.stringify(items.map(item => [item.id, item.sku, item.quantity, item.offerId, item.productUrl]));
  const name = retailerName(store);

  const loadCart = async () => {
    setLoading(true);
    const pendingWindow = window.open('about:blank', '_blank');
    if (!pendingWindow && store === 'Lider') {
      setLoading(false);
      toast({ title: 'El navegador bloqueó el visor', description: 'Abre las fichas de Líder desde tu lista o permite las ventanas emergentes.' });
      return;
    }
    if (pendingWindow) {
      pendingWindow.opener = null;
      pendingWindow.document.title = `Preparando carro en ${name}`;
      pendingWindow.document.body.textContent = 'Preparando tu carro seguro…';
    }

    try {
      const handoff = await SupermarketCartService.prepareHandoff(store, handoffItems(items));
      const targetUrl = handoff.sessionUrl ?? handoff.cartUrl;

      if (!handoff.supported || !targetUrl) {
        pendingWindow?.close();
        throw new Error(handoff.reason || 'El supermercado no pudo iniciar una sesión de compra.');
      }

      if (pendingWindow && !pendingWindow.closed) {
        pendingWindow.location.replace(targetUrl);
        if (store === 'Lider') setLastBasket(basket);
        pendingWindow.focus();
      } else if (store === 'Lider') {
        throw new Error('El visor se cerró. Puedes seguir con las fichas de tu lista en esta página.');
      } else {
        window.location.assign(targetUrl);
      }

      const assisted = handoff.mode === 'remote_browser';
      const isPartial = partial || handoff.missingItems.length > 0;
      const confirmedUnimarc = store === 'Unimarc' && handoff.mode === 'direct_url';
      toast({
        title: confirmedUnimarc ? 'Carro preparado en Unimarc'
          : assisted ? `Sesión para cargar el carro en ${name}` : `Enlace de compra abierto en ${name}`,
        description: assisted
          ? `${handoff.plannedCount} por cargar. Si la tienda pide ubicación, entrega, cuenta o una verificación humana, completa ese paso en el visor. El carro solo se marcará listo al verificarlo.${isPartial ? ' La lista tiene productos pendientes.' : ''}`
          : confirmedUnimarc
            ? `Unimarc confirmó las cantidades de ${handoff.plannedCount} ${handoff.plannedCount === 1 ? 'producto' : 'productos'}${isPartial ? ' de una lista parcial' : ''}. Revisa el carro en la nueva pestaña y, si la tienda pide tu correo, ingrésalo allí.`
            : `Enviamos la solicitud para cargar ${handoff.plannedCount} productos${isPartial ? ' de una lista parcial' : ''}. Confirma los productos y cantidades en la tienda: abrir el enlace no verifica el carro.`,
      });
    } catch (error) {
      pendingWindow?.close();
      setManualOpen(true);
      toast({
        title: 'No se pudo preparar el carro',
        description: error instanceof Error ? error.message : 'La tienda no respondió.',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const buttonLabel = partial
    ? `Abrir ${items.length} ${items.length === 1 ? 'producto disponible' : 'productos disponibles'} en ${name}`
    : store === 'Unimarc' ? 'Abrir carro en Unimarc'
      : ASSISTED_STORES.has(store)
      ? `Abrir carro asistido en ${name}`
      : `Abrir canasta en ${name}`;

  const offerOwnBrowser = items.length > 0;

  return (
    <div className="flex flex-col items-start gap-2">
    {store === 'Lider' && offerOwnBrowser && <LiderShoppingList items={items} listId={listId} />}
    <button
      type="button"
      onClick={() => void loadCart()}
      disabled={loading || items.length === 0}
      title={store === 'Lider'
          ? 'Líder puede pedir una verificación humana antes de cargar los productos.'
          : undefined}
      className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
      style={{ background: 'var(--cc-copper)' }}
    >
      {loading
        ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        : <ShoppingCart className="h-4 w-4" aria-hidden="true" />}
      {loading ? 'Preparando…' : store === 'Lider' && lastBasket === basket ? 'Continuar mi compra en Líder' : buttonLabel}
      {!loading && <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
    </button>
    {offerOwnBrowser && store === 'Lider' && (
      <p className="max-w-lg text-xs cc-text-secondary">Si la misma canasta sigue activa, retomas el visor. Si venció o lo cerraste, se inicia otro.
        Si falla una ficha, el visor busca el mismo código en Líder. Si te pide verificación otra vez,
        revisa lo agregado en el visor antes de seguir con la lista manual. El carro de tu navegador puede ser distinto.</p>
    )}
    {offerOwnBrowser && store !== 'Lider' && (
      <details open={manualOpen || undefined} className="w-full max-w-md text-xs cc-text-secondary">
        <summary className="cursor-pointer font-semibold">Prefiero comprar en mi navegador</summary>
        <p className="mt-2">
          Si la tienda no cargó todo, abre cada ficha en tu navegador y agrega la cantidad indicada. Convive no puede comprobar lo que agregas allí:
        </p>
        <ol className="mt-2 space-y-1">
          {items.map(item => {
            const fallback = storeSearchUrl(store, item.name);
            let href = fallback;
            try {
              const product = new URL(item.productUrl || '');
              const official = fallback && new URL(fallback);
              if (official && product.protocol === 'https:' && !product.username && !product.password
                  && product.hostname.replace(/^www\./, '') === official.hostname.replace(/^www\./, '')) {
                href = product.href;
              }
            } catch { /* Use the store search link for missing or invalid product URLs. */ }
            return (
              <li key={item.id} className="flex items-baseline gap-1.5">
                <span className="font-semibold">{item.quantity} ×</span>
                {href
                  ? <a href={href} target="_blank" rel="noreferrer" className="underline">{item.name}</a>
                  : <span>{item.name}</span>}
              </li>
            );
          })}
        </ol>
      </details>
    )}
    </div>
  );
}
