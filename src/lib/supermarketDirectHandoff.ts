import 'server-only';

import { foldAccents } from '@/lib/supermarketText';
import type {
  SupermarketCartHandoff,
  SupermarketCartHandoffItem,
  SupermarketStore,
} from '@/lib/types';

export const VTEX_STORES: Partial<Record<SupermarketStore, string>> = {
  Jumbo: 'https://jumbo.vtexcommercestable.com.br',
  'Santa Isabel': 'https://santaisabel.vtexcommercestable.com.br',
  Unimarc: 'https://unimarc.vtexcommercestable.com.br',
};

const MAX_URL_LENGTH = 7_500;
/**
 * Margen sobre el precio cotizado. El precio del catalogo puede tener hasta
 * cuatro dias, asi que un movimiento chico es normal; uno grande significa que
 * estamos por agregar otro producto, no el que la persona eligio.
 */
const PRICE_TOLERANCE = 0.15;
const FETCH_TIMEOUT_MS = 10_000;
const LOOKUP_CONCURRENCY = 8;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(asRecord).filter((entry): entry is Record<string, unknown> => entry !== null)
    : [];
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json', 'Accept-Language': 'es-CL,es;q=0.9' },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function productWords(value: string): string[] {
  return foldAccents(value).split(/[^a-z0-9]+/).filter(word => word.length > 1);
}

function pricePlausible(quoted: number | undefined, offered: number): boolean {
  if (!quoted || quoted <= 0) return true;
  return Math.abs(offered - quoted) <= quoted * PRICE_TOLERANCE;
}

function nameScore(expected: string, candidate: string): number {
  const wanted = productWords(expected);
  if (wanted.length === 0) return 0;
  const actual = new Set(productWords(candidate));
  return wanted.filter(word => actual.has(word)).length / wanted.length;
}

function vtexSlug(productUrl: string | undefined, allowedHost: string): string | null {
  if (!productUrl) return null;
  try {
    const url = new URL(productUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.port
        || url.hostname.replace(/^www\./, '') !== allowedHost.replace(/^www\./, '')) return null;
    const path = url.pathname.replace(/^\/+|\/+$/g, '');
    if (/^[a-z0-9%-]+\/p$/i.test(path)) return path;
    const product = path.match(/^product\/([a-z0-9%-]+)$/i);
    return product ? `${product[1]}/p` : null;
  } catch {
    return null;
  }
}

function availableVtexOffers(products: Record<string, unknown>[], item: SupermarketCartHandoffItem, publicSeller?: string) {
  return products.flatMap(product => {
    const productName = text(product.productName);
    return records(product.items).flatMap(variant => {
      const sku = text(variant.itemId);
      const ean = text(variant.ean);
      const name = text(variant.nameComplete) || productName;
      return records(variant.sellers).flatMap(seller => {
        const sellerId = text(seller.sellerId) || '1';
        const offer = asRecord(seller.commertialOffer);
        const price = number(offer?.Price);
        if (!sku || (publicSeller && sellerId !== publicSeller)
            || number(offer?.AvailableQuantity) < item.quantity || price <= 0) return [];
        return [{
          sku,
          ean,
          seller: sellerId,
          name,
          score: nameScore(item.name, name),
          price,
        }];
      });
    });
  }).sort((left, right) => right.score - left.score || left.price - right.price);
}

async function resolveVtexItem(
  base: string,
  item: SupermarketCartHandoffItem,
  publicHost: string,
  publicSeller?: string,
): Promise<{ sku: string; seller: string; quantity: number; name: string } | null> {
  const sku = text(item.sku);
  if (sku) {
    const products = records(await fetchJson(
      `${base}/api/catalog_system/pub/products/search?fq=skuId:${encodeURIComponent(sku)}`,
    ));
    const exact = availableVtexOffers(products, item, publicSeller)
      .find(offer => offer.sku === sku && offer.score >= 0.8);
    if (exact) return { ...exact, name: item.name, quantity: item.quantity };
  }

  // Only product-page identity can recover a stale catalog SKU. A free-text
  // search may find a similarly named package but must not add it silently.
  const slug = vtexSlug(item.productUrl, publicHost);
  if (!slug) return null;
  const products = records(await fetchJson(
    `${base}/api/catalog_system/pub/products/search/${slug}`,
  ));
  const offers = availableVtexOffers(products, item, publicSeller);
  const exact = offers.find(offer => (offer.sku === sku || (sku && offer.ean === sku)) && offer.score >= 0.8);
  if (exact) return { ...exact, name: item.name, quantity: item.quantity };

  const normalized = (name: string) => foldAccents(name).replace(/[^a-z0-9]+/g, '');
  const byName = offers.filter(offer => normalized(offer.name) === normalized(item.name) && pricePlausible(item.price, offer.price));
  const unique = new Set(byName.map(offer => offer.sku));
  return unique.size === 1 ? { ...byName[0], name: item.name, quantity: item.quantity } : null;
}

async function resolveInChunks<T, R>(
  values: T[],
  resolve: (value: T) => Promise<R>,
): Promise<R[]> {
  const output: R[] = [];
  for (let index = 0; index < values.length; index += LOOKUP_CONCURRENCY) {
    output.push(...await Promise.all(values.slice(index, index + LOOKUP_CONCURRENCY).map(resolve)));
  }
  return output;
}

/** URL del carro precargado de Cencosud: una sola visita agrega todo. */
export function buildCencosudCartUrl(
  host: string,
  resolved: Array<{ sku: string; quantity: number; name: string }>,
) {
  const included: typeof resolved = [];
  for (const item of resolved) {
    const next = [...included, item];
    const url = `${host}/?sku=${next.map(entry => encodeURIComponent(entry.sku)).join(',')}&qty=${next.map(entry => entry.quantity).join(',')}`;
    if (url.length > MAX_URL_LENGTH) break;
    included.push(item);
  }
  return {
    url: included.length
      ? `${host}/?sku=${included.map(entry => encodeURIComponent(entry.sku)).join(',')}&qty=${included.map(entry => entry.quantity).join(',')}`
      : null,
    included: included.map(entry => entry.name),
  };
}

function buildVtexUrl(
  base: string,
  resolved: Array<{ sku: string; seller: string; quantity: number; name: string }>,
) {
  const params = new URLSearchParams();
  const included: string[] = [];
  for (const item of resolved) {
    const next = new URLSearchParams(params);
    next.append('sku', item.sku);
    next.append('qty', String(item.quantity));
    next.append('seller', item.seller);
    next.set('sc', '1');
    next.set('redirect', 'true');
    const candidate = `${base}/checkout/cart/add?${next.toString()}`;
    if (candidate.length > MAX_URL_LENGTH) break;
    params.delete('sc');
    params.delete('redirect');
    params.append('sku', item.sku);
    params.append('qty', String(item.quantity));
    params.append('seller', item.seller);
    included.push(item.name);
  }
  params.set('sc', '1');
  params.set('redirect', 'true');
  return {
    url: included.length ? `${base}/checkout/cart/add?${params.toString()}` : null,
    included,
  };
}

async function resolveShopifyVariant(item: SupermarketCartHandoffItem) {
  if (!item.productUrl) return null;
  try {
    const url = new URL(item.productUrl);
    if (url.hostname !== 'irurzun.cl' && url.hostname !== 'www.irurzun.cl') return null;
    const product = asRecord(await fetchJson(`${url.origin}${url.pathname.replace(/\/+$/, '')}.js`));
    const variants = records(product?.variants);
    const wanted = text(item.sku);
    const variant = variants.find(entry => (
      text(entry.id) === wanted || text(entry.sku) === wanted || text(entry.barcode) === wanted
    )) ?? variants.find(entry => entry.available !== false);
    const id = text(variant?.id);
    return id ? { id, quantity: item.quantity, name: item.name } : null;
  } catch {
    return null;
  }
}

/**
 * Carro precargado oficial de Cencosud (22-11-2026). Jumbo y Santa Isabel publican
 * para asistentes de IA una API documentada (/.well-known/ai-plugin.json →
 * /openapi.json, operación buildCartUrl): `https://www.jumbo.cl/?sku=A,B&qty=2,1`
 * "agrega automáticamente los productos al carro y abre el carro" en el navegador
 * de la persona, con su sesión. Reemplaza al checkout de vtexcommercestable, que
 * en Jumbo caía al login de administración de VTEX y en Santa Isabel mostraba una
 * plantilla sin marca. Los SKU son los mismos itemId de VTEX que ya resolvemos.
 */
export const CENCOSUD_CART_HOSTS: Partial<Record<SupermarketStore, string>> = {
  Jumbo: 'https://www.jumbo.cl',
  'Santa Isabel': 'https://www.santaisabel.cl',
};

/** Cadenas sin enlace directo utilizable: su carro lo carga el navegador remoto. */
export const DIRECT_CART_DISABLED = new Set<string>(['Unimarc']);

export function supportsDirectCartHandoff(store: string): boolean {
  if (DIRECT_CART_DISABLED.has(store)) return false;
  return store === 'Irurzun'
    || Object.prototype.hasOwnProperty.call(VTEX_STORES, store);
}

export async function prepareDirectCartHandoff(
  store: string,
  items: SupermarketCartHandoffItem[],
): Promise<SupermarketCartHandoff> {
  if (store === 'Irurzun') {
    const resolved = await resolveInChunks(items, resolveShopifyVariant);
    const available = resolved.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    const included: typeof available = [];
    for (const entry of available) {
      const next = [...included, entry];
      const url = `https://irurzun.cl/cart/${next.map(item => `${encodeURIComponent(item.id)}:${item.quantity}`).join(',')}`;
      if (url.length > MAX_URL_LENGTH) break;
      included.push(entry);
    }
    const includedNames = new Set(included.map(entry => entry.name));
    return {
      supported: included.length > 0,
      store,
      mode: 'direct_url',
      cartUrl: included.length
        ? `https://irurzun.cl/cart/${included.map(item => `${encodeURIComponent(item.id)}:${item.quantity}`).join(',')}`
        : undefined,
      plannedCount: included.length,
      missingItems: items.filter(item => !includedNames.has(item.name)).map(item => item.name),
      reason: included.length ? undefined : 'Irurzun no confirmó variantes disponibles para esta lista.',
    };
  }

  const base = DIRECT_CART_DISABLED.has(store) ? undefined : VTEX_STORES[store as SupermarketStore];
  if (base) {
    const cencosudHost = CENCOSUD_CART_HOSTS[store as SupermarketStore];
    const publicHost = cencosudHost ? new URL(cencosudHost).hostname : 'www.unimarc.cl';
    const resolved = await resolveInChunks(items, item => resolveVtexItem(base, item, publicHost, cencosudHost ? '1' : undefined));
    const available = resolved.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    const built = cencosudHost ? buildCencosudCartUrl(cencosudHost, available) : buildVtexUrl(base, available);
    let includedCount = 0;
    return {
      supported: Boolean(built.url),
      store,
      mode: 'direct_url',
      cartUrl: built.url ?? undefined,
      plannedCount: built.included.length,
      missingItems: items.filter((_item, index) => !resolved[index] || ++includedCount > built.included.length).map(item => item.name),
      reason: built.url ? undefined : `${store} no confirmó SKU y stock para esta lista.`,
    };
  }

  return {
    supported: false,
    store,
    mode: 'unavailable',
    plannedCount: 0,
    missingItems: [],
    reason: 'Esta cadena no ofrece un enlace oficial de carro directo.',
  };
}
