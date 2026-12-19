import crypto from 'node:crypto';
import { groupLiderItems } from './liderSession.mjs';
import { officialProductKey } from './cartVerification.mjs';

const MAX_ITEMS = 200;

export const STORE_CONFIGS = Object.freeze({
  Jumbo: {
    hosts: ['www.jumbo.cl', 'jumbo.cl'],
    directHosts: ['jumbo.vtexcommercestable.com.br'],
    cartUrl: 'https://www.jumbo.cl/checkout/#/cart',
    cartMode: 'vtex',
    addSelectors: ['button[data-cnstrc-btn="add_to_cart"]', 'button.product-add-cart[aria-label="Agregar"]', 'button[aria-label*="Agregar" i]'],
    plusSelectors: ['button.product-change-quantity-btn.add', 'button[aria-label="Agregar otro"]', 'button[aria-label*="Aumentar" i]'],
    quantitySelectors: ['.product-control input[type="number"]', '.product-control [data-quantity]'],
    cartSelectors: ['button[aria-label*="carro" i]', 'a[aria-label*="carro" i]', '[data-testid*="cart" i]'],
  },
  'Santa Isabel': {
    hosts: ['www.santaisabel.cl', 'santaisabel.cl'],
    directHosts: ['santaisabel.vtexcommercestable.com.br'],
    cartUrl: 'https://www.santaisabel.cl/checkout/#/cart',
    cartMode: 'vtex',
    addSelectors: ['button[data-cnstrc-btn="add_to_cart"]', 'button.product-add-cart[aria-label="Agregar"]', 'button[aria-label*="Agregar" i]'],
    plusSelectors: ['button.product-change-quantity-btn.add', 'button[aria-label="Agregar otro"]', 'button[aria-label*="Aumentar" i]'],
    quantitySelectors: ['.product-control input[type="number"]', '.product-control [data-quantity]'],
    cartSelectors: ['button[aria-label*="carro" i]', 'a[aria-label*="carro" i]', '[data-testid*="cart" i]'],
  },
  Lider: {
    hosts: ['super.lider.cl', 'www.lider.cl', 'lider.cl'],
    directHosts: [],
    cartUrl: 'https://www.lider.cl/cart',
    cartMode: 'dom',
    // The add-to-cart-section also contains quantity decrease/increase buttons
    // once an item is present. Never treat those as an add action.
    addSelectors: ['button[data-automation-id="atc"]'],
    inCartSelectors: ['[data-testid="add-to-cart-section"] button[aria-label^="Reducir las unidades"]'],
    plusSelectors: ['button[aria-label*="Aumentar" i]', 'button[aria-label="Agregar otro"]', 'button[data-testid*="increment"]'],
    quantitySelectors: ['input[aria-label*="Cantidad" i]', '[data-testid*="quantity"] input'],
    cartSelectors: ['button[data-automation-id="cart-button-header"]', 'button[aria-label*="carro" i]', '[data-testid*="cart"]'],
  },
  Unimarc: {
    hosts: ['www.unimarc.cl', 'unimarc.cl'],
    directHosts: ['unimarc.vtexcommercestable.com.br'],
    cartMode: 'vtex',
    storefrontCartOnly: true,
    openCartSelectors: [
      'button[aria-label="Carro de compras" i]', 'button[aria-label="Carrito de compras" i]',
      'header :is(button,a,[role="button"]):is([aria-label^="Carro" i],[aria-label^="Carrito" i],[title^="Carro" i],[title^="Carrito" i])',
      'header :is(button,a,[role="button"]):has(svg:is([aria-label^="Carro" i],[aria-label^="Carrito" i]))',
    ],
    cartRows: { roots: ['main'], lines: ['[data-testid="cart-item"]', '[data-testid^="cart-item-"]', '[class*="CartItem_"]'], quantities: ['input[type="number"]', '[data-quantity]', '[data-testid="quantity"]'] },
    addSelectors: ['[aria-label="Agregar"]', 'svg[aria-label="Agregar al carrito"]', '[class*="ShelfAddToCart_addToCart"]'],
    plusSelectors: ['button[aria-label="Agregar otro"]', '[aria-label*="Aumentar" i]', '[class*="ShelfAddToCart"] [aria-label="Agregar"]'],
    quantitySelectors: ['[class*="ShelfAddToCart"] input', '[class*="ShelfAddToCart"] [class*="quantity"]'],
    cartSelectors: ['button[aria-label*="carro" i]', '[aria-label*="carrito" i]:not([aria-label*="Agregar" i])'],
  },
  Tottus: {
    hosts: ['www.tottus.cl', 'tottus.cl'],
    directHosts: [],
    cartUrl: 'https://www.tottus.cl/tottus-cl/basket',
    cartSectionSelector: 'button[aria-expanded="false"][aria-controls]',
    publicAddLabel: 'Agregar al Carro',
    cartMode: 'dom',
    addSelectors: ['#add-to-cart-button', 'main button[data-testid="add-to-cart"]'],
    plusSelectors: ['.cart-persist button.add-to-cart-button', '.cart-persist button[aria-label*="Aumentar" i]'],
    cartRows: { semanticSellerRows: true, quantities: ['input:disabled', 'input[type="number"]', '[data-testid="quantity"]', '[data-quantity]', '.count-from-cart'] },
    quantitySelectors: ['.cart-persist .count-from-cart', 'input[aria-label*="Cantidad" i]', '[data-testid*="quantity"] input'],
    cartSelectors: ['#testId-UserAction-basket + span', '[class*="UserActions-module_has-count"]', '[data-testid*="cart"]', 'button[aria-label*="carro" i]'],
  },
  aCuenta: {
    hosts: ['www.acuenta.cl', 'acuenta.cl'],
    directHosts: [],
    cartUrl: 'https://www.acuenta.cl/checkout/#/cart',
    cartMode: 'dom',
    verifyPdpIncrement: true,
    openCartSelectors: ['button[data-testid="header-cart-button"]'],
    addSelectors: ['[data-testid="detail-cart-quantifier"] button[data-add-button="true"]', 'main button[data-automation-id="add-to-cart"]', '[data-testid="detail-cart-quantifier"] button[data-testid="add-button"]', 'main button[data-add-button="true"]'],
    plusSelectors: ['[data-testid="detail-cart-quantifier"] button[data-testid="Add__to__cart"]'],
    cartRows: { acuentaDrawerRows: true, quantities: ['[data-testid="cart-quantifier-spinner"] input'] },
    quantitySelectors: ['[data-testid="detail-cart-quantifier"] [data-testid="cart-quantifier-spinner"] input[type="number"]'],
    cartSelectors: ['[data-testid="header-cart-button"]', '[data-testid*="cart-count"]', 'button[aria-label*="carro" i]'],
  },
  Irurzun: {
    hosts: ['irurzun.cl', 'www.irurzun.cl'],
    directHosts: ['irurzun.cl', 'www.irurzun.cl'],
    cartUrl: 'https://irurzun.cl/cart',
    cartMode: 'shopify',
    addSelectors: ['button.sticky-add-to-cart__button', 'button[data-testid="standalone-add-to-cart"]', 'button[name="add"].add-to-cart-button'],
    plusSelectors: ['button[aria-label="Agregar otro"]', 'button[name="plus"]', 'button.quantity-plus'],
    quantitySelectors: ['input[name="quantity"]'],
    cartSelectors: ['[data-testid="cart-drawer-trigger"]', 'button[aria-label="Carrito"]', 'button[aria-label*="carro" i]'],
    quantityBeforeAdd: true,
    quantityControlAddsToCart: true,
  },
});

export class InputError extends Error {}

function text(value, max) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
}

function quantity(value) {
  return Math.min(99, Math.max(1, Math.round(Number(value) || 1)));
}

function exactHttpsUrl(value, hosts) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function uniqueText(values) {
  return [...new Set(values.map(value => text(value, 240)).filter(Boolean))].slice(0, MAX_ITEMS);
}

export function sanitizeSessionRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InputError('Solicitud inválida.');
  const store = text(body.store, 40);
  const config = STORE_CONFIGS[store];
  if (!config) throw new InputError('Supermercado no compatible.');

  const rawItems = Array.isArray(body.items) ? body.items.slice(0, MAX_ITEMS) : [];
  const missingItems = uniqueText(Array.isArray(body.missingItems) ? body.missingItems : []);
  const rejected = [];
  const items = rawItems.flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const name = text(entry.name, 240);
    if (!name) return [];
    const productUrl = exactHttpsUrl(entry.productUrl, config.hosts);
    if (!productUrl || !officialProductKey(store, productUrl, config.hosts) ||
        (store === 'Lider' && entry.sku && new URL(productUrl).pathname.replace(/\/$/, '').split('/').pop() !== String(entry.sku).trim())) {
      rejected.push(name);
      return [];
    }
    return [{
      id: text(entry.id, 100) || `item-${index + 1}`,
      name,
      requestedTerm: text(entry.requestedTerm, 100) || name,
      quantity: quantity(entry.quantity),
      productUrl,
      sku: text(entry.sku, 80) || undefined,
      offerId: text(entry.offerId, 160) || undefined,
      // Unidad de venta que Lider espera en `updateItems` (EACH, etc).
      salesUnit: text(entry.salesUnit, 32) || undefined,
    }];
  });

  const directCartUrl = exactHttpsUrl(body.directCartUrl, config.directHosts);
  if (!directCartUrl && items.length === 0) {
    throw new InputError('No hay fichas válidas para cargar en este supermercado.');
  }
  const requestedPlannedCount = Math.min(MAX_ITEMS, Math.max(0, Math.round(Number(body.plannedCount) || 0)));
  const lines = store === 'Lider' ? groupLiderItems(items, config.hosts) : items;
  if (lines.some(item => item.quantity > 99)) throw new InputError('Máximo 99 unidades por producto.');
  const plannedCount = directCartUrl ? requestedPlannedCount : lines.length;
  if (directCartUrl && plannedCount === 0) throw new InputError('El enlace directo no contiene productos confirmados.');

  return {
    store,
    config,
    items: lines,
    directCartUrl,
    plannedCount,
    missingItems: uniqueText([...missingItems, ...rejected]),
  };
}

/** Incluye sku, offerId y salesUnit: un reintento con el catálogo corregido no puede reusar la sesión vieja. */
export function sessionFingerprint(userId, payload) {
  return crypto.createHash('sha256').update(JSON.stringify({
    userId,
    store: payload.store,
    missing: payload.store === 'Lider' ? payload.missingItems : undefined,
    directCartUrl: payload.directCartUrl,
    items: payload.items.map(item => [
      item.id,
      item.quantity,
      item.productUrl,
      item.sku || '',
      item.offerId || '',
      item.salesUnit || '',
    ]),
  })).digest('hex');
}

export function publicStatus(session) {
  return {
    store: session.store,
    status: session.status,
    stopped: session.stopped || undefined,
    hardExpiresAt: session.hardExpiresAt ? new Date(session.hardExpiresAt).toISOString() : undefined,
    current: session.current,
    total: session.total,
    added: session.added,
    failed: session.failed,
    detail: session.detail,
    itemName: session.itemName || undefined,
    // Lo que la tienda dice que cobra, leido de su propio carro. Para Lider y
    // aCuenta es el unico total real que llegamos a ver: no exponen una
    // simulacion como las cadenas VTEX.
    cartTotal: session.cartTotal || undefined,
    missingItems: session.missingItems,
    expiresAt: new Date(session.expiresAt).toISOString(),
  };
}
