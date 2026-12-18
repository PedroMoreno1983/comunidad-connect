'use client';

import { useState } from 'react';
import { ExternalLink, Loader2, ShoppingCart } from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { SupermarketCartService } from '@/lib/api';
import { storeSearchUrl } from '@/lib/supermarket/text';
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

function liderProductUrl(item: SupermarketSearchCandidate) {
  try {
    const url = new URL(item.productUrl || '');
    const id = url.pathname.match(/^\/ip\/(?:[^/]+\/)?(\d+)\/?$/)?.[1];
    if (url.origin === 'https://super.lider.cl' && !url.username && !url.password
        && id && (!item.sku || item.sku === id)) return url.origin + url.pathname;
  } catch { /* Se ofrece la búsqueda cuando falta la ficha. */ }
}

function productLabel(item: SupermarketSearchCandidate) {
  const brand = item.brand?.trim();
  return brand && !item.name.toLowerCase().includes(brand.toLowerCase()) ? item.name + ' · ' + brand : item.name;
}

function LiderShoppingList({ items }: { items: SupermarketSearchCandidate[] }) {
  const [copyError, setCopyError] = useState(false);
  const { toast } = useToast();
  async function copy() {
    const lines = items.map(item => item.quantity + ' × ' + productLabel(item));
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopyError(false);
      toast({ title: 'Lista copiada con las cantidades', variant: 'success' });
    } catch {
      setCopyError(true);
    }
  }
  return (
    <section aria-label="Comprar en mi navegador" className="w-full max-w-lg rounded-xl border p-4 text-sm cc-text-primary">
      <h3 className="font-bold">Comprar en Líder desde mi navegador</h3>
      <p className="mt-1 text-xs cc-text-secondary">
        Si se repite la verificación del carro asistido, vuelve aquí. Abre cada producto en otra pestaña y agrega la cantidad indicada.
        Si la ficha no existe, usa la búsqueda o copia la lista para comprar en la app de Líder.
        Revisa antes el carro de Líder para evitar duplicados.
      </p>
      <ol className="mt-3 divide-y">
        {items.map(item => {
          const url = liderProductUrl(item);
          const label = productLabel(item);
          const search = storeSearchUrl('Lider', label.replace(' · ', ' '));
          return (
            <li key={item.id} className="py-2">
              <p><strong>{item.quantity} × </strong>{label}</p>
              <div className="mt-1 flex flex-wrap gap-3 text-xs font-semibold underline">
                {url && <a href={url} target="_blank" rel="noopener noreferrer" aria-label={'Abrir ficha de ' + item.name}>Abrir ficha</a>}
                {search && <a href={search} target="_blank" rel="noopener noreferrer" aria-label={'Buscar en Líder ' + item.name}>Buscar en Líder</a>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-xs font-semibold">
        <button type="button" className="rounded-lg border px-3 py-2" onClick={copy}>Copiar lista con cantidades</button>
        <a className="underline" href="https://super.lider.cl/cart" target="_blank" rel="noopener noreferrer">Revisar carro en Líder</a>
      </div>
      {copyError && <p role="alert">No se pudo copiar. Selecciona el texto de la lista para copiarlo manualmente.</p>}
    </section>
  );
}

function retailerName(store: string): string {
  return store === 'Lider' ? 'Líder' : store;
}

export function RemoteCartButton({ store, items, complete }: SupermarketCartButtonProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const partial = complete === false;
  const [manualOpen, setManualOpen] = useState(false);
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
    {store === 'Lider' && offerOwnBrowser && <LiderShoppingList items={items} />}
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
      {loading ? 'Preparando…' : buttonLabel}
      {!loading && <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
    </button>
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
