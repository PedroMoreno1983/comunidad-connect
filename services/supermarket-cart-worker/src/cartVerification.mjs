// Check storefront errors and the explicit sign-in sheet, not the header's
// always-visible "Inicia sesión" text. A badge or an orderForm can survive a 404.
export function unimarcCartState(text) {
  const value = String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  if (/\b404\b/.test(value) && /oo+ps|pagina no encontrada|page not found|no encontramos (?:esta|la) pagina/.test(value)) return 'not-found';
  if (/iniciar sesion o registrarse|continuar como invitado/.test(value)) return 'guest-or-sign-in';
  return 'unobstructed';
}

export const LIDER_CART_LINKS_SCRIPT = `
  return [...document.querySelectorAll('a[href]')]
    .filter(a => /en el carro/i.test(a.getAttribute('aria-label') || ''))
    .map(a => ({ href: a.href, label: a.getAttribute('aria-label') }));
`;

function liderProductKey(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port
        || !['super.lider.cl', 'www.lider.cl', 'lider.cl'].includes(url.hostname)) return '';
    const id = url.pathname.match(/^\/ip\/(?:[^/]+\/)+(\d+)\/?$/)?.[1];
    return id ? id.replace(/^0+(?=\d)/, '') : '';
  } catch { return ''; }
}

export function verifyDirectCart(url, mode, payload) {
  if (!Array.isArray(payload?.items)) return false;
  const target = new URL(url);
  const expected = new Map();
  const actual = new Map();
  let allAvailable = true;
  const add = (map, key, quantity) => map.set(key, (map.get(key) || 0) + Number(quantity));
  if (mode === 'vtex') {
    const ids = target.searchParams.getAll('sku');
    const quantities = target.searchParams.getAll('qty');
    const sellers = target.searchParams.getAll('seller');
    ids.forEach((id, i) => add(expected, `${id}:${sellers[i] || '1'}`, quantities[i]));
    payload.items.forEach(item => {
      add(actual, `${item.id}:${item.seller}`, item.quantity);
      if (item.availability && item.availability !== 'available') allAvailable = false;
    });
  } else if (mode === 'shopify') {
    target.pathname.split('/cart/')[1]?.split(',').forEach(line => {
      const [id, quantity] = line.split(':');
      add(expected, id, quantity);
    });
    payload.items.forEach(item => add(actual, String(item.variant_id), item.quantity));
  }
  return allAvailable
    && expected.size > 0
    && actual.size === expected.size
    && [...expected].every(([id, quantity]) => Number.isInteger(quantity) && quantity > 0 && actual.get(id) === quantity);
}

/** Compare actual cart quantities; a changing header is not evidence of an item. */
export function verifyLiderCart(expected, links) {
  const actual = new Map();
  for (const link of links) {
    const match = String(link.label || '').match(/,\s*(\d+)\s+en el carro\s*$/i);
    const key = liderProductKey(link.href);
    // The cart renders image and title links for each line. Do not count twice.
    if (match && key) actual.set(key, Number(match[1]));
  }
  const wanted = new Map();
  for (const item of expected) {
    const key = liderProductKey(item.productUrl);
    wanted.set(key, (wanted.get(key) || 0) + item.quantity);
  }
  const missingItems = expected.filter(item => {
    const key = liderProductKey(item.productUrl);
    return !key || actual.get(key) !== wanted.get(key);
  }).map(item => item.name);
  const unexpectedProducts = [...actual.keys()].filter(key => !wanted.has(key));
  const excess = [...wanted].filter(([key, count]) => actual.get(key) > count).length;
  return {
    ...(excess ? { excess } : {}),
    complete: expected.length > 0 && missingItems.length === 0 && unexpectedProducts.length === 0,
    verified: expected.length - missingItems.length,
    missingItems: [...new Set(missingItems)],
    unexpectedProducts,
  };
}

/** Only public PDP links accepted for automatic clicks and identity comparison. */
export function officialProductKey(store, value, hosts) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !hosts.includes(u.hostname)) return '';
    const path = u.pathname.replace(/\/+$/, '').toLowerCase();
    if (store === 'Tottus') {
      const match = path.match(/^\/tottus-cl\/articulo\/(\d+)(?:\/[^/]+)?(?:\/(\d+))?$/);
      return match ? `tottus:${match[1]}${match[2] ? ':' + match[2] : ''}` : '';
    }
    if (store === 'Lider') {
      const id = liderProductKey(u.href);
      return id ? 'lider:' + id : '';
    }
    if (store === 'Irurzun' && /^\/products\/[^/]+$/.test(path)) return 'irurzun:' + path;
    if (store === 'Unimarc' && /^\/product\/[^/]+$/.test(path)) return 'unimarc:' + path;
    if (store === 'aCuenta' && /^\/p\/[^/]+$/.test(path)) {
      // The public PDP slug ends with the product ID also rendered in the drawer.
      const id = path.match(/-(\d+)$/)?.[1];
      return id ? 'acuenta:' + id : 'acuenta:' + path;
    }
    if ((store === 'Jumbo' || store === 'Santa Isabel' || store === 'Unimarc') && /^\/[^/]+\/p$/.test(path)) return 'vtex:' + path;
  } catch { /* An invalid or non-product URL can't be verified. */ }
  return '';
}

/** Compare a trusted cart feed (documented VTEX) against exact SKU and quantity. */
export function verifyVtexItems(expected, payload) {
  const rows = Array.isArray(payload?.items) ? payload.items : null;
  if (!rows || !expected.every(item => String(item.sku || '').trim())) return null;
  const wanted = new Map();
  const actual = new Map();
  for (const item of expected) wanted.set(String(item.sku), (wanted.get(String(item.sku)) || 0) + item.quantity);
  let unknown = false;
  for (const row of rows) {
    const id = String(row?.id || '');
    const count = row?.quantity;
    // An unavailable item, a missing SKU, or non-integer quantity cannot certify a cart.
    if (!id || row.availability !== 'available' || !Number.isInteger(count) || count <= 0) {
      unknown = true;
      continue;
    }
    actual.set(id, (actual.get(id) || 0) + count);
  }
  const missingItems = expected.filter(item => actual.get(String(item.sku)) !== wanted.get(String(item.sku))).map(item => item.name);
  const unexpectedProducts = [...actual.keys()].filter(key => !wanted.has(key));
  return { complete: !unknown && expected.length > 0 && missingItems.length === 0 && unexpectedProducts.length === 0, verified: expected.length - missingItems.length, missingItems, unexpectedProducts };
}

/** Explicit cart lines only; product title, clicks, and header count are not proof. */
export function verifyCartRows(store, hosts, expected, rows) {
  const wanted = new Map();
  const actual = new Map();
  let ambiguous = !Array.isArray(rows);
  for (const item of expected) {
    const key = officialProductKey(store, item.productUrl, hosts);
    if (key) wanted.set(key, (wanted.get(key) || 0) + item.quantity);
    else ambiguous = true;
  }
  for (const row of Array.isArray(rows) ? rows : []) {
    const keys = [...new Set((Array.isArray(row.links) ? row.links : []).map(href => officialProductKey(store, href, hosts)).filter(Boolean))];
    if (store === 'aCuenta' && typeof row.productId === 'string' && /^\d+$/.test(row.productId)) {
      const cartKey = 'acuenta:' + row.productId;
      if (!keys.includes(cartKey)) keys.push(cartKey);
    }
    if (keys.length !== 1 || !Number.isInteger(row.quantity) || row.quantity < 1) {
      ambiguous = true;
      continue;
    }
    const [key] = keys;
    actual.set(key, (actual.get(key) || 0) + row.quantity);
  }
  const missingItems = expected.filter(item => {
    const key = officialProductKey(store, item.productUrl, hosts);
    return !key || actual.get(key) !== wanted.get(key);
  }).map(item => item.name);
  const unexpectedProducts = [...actual.keys()].filter(key => !wanted.has(key));
  return { complete: !ambiguous && expected.length > 0 && missingItems.length === 0 && unexpectedProducts.length === 0, verified: expected.length - missingItems.length, missingItems, unexpectedProducts };
}

export const CART_ROWS_SCRIPT = `
  const config = arguments[0];
  const visible = el => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.display !== 'none' && s.visibility !== 'hidden';
  };
  const query = (root, selectors) => [...new Set(selectors.flatMap(selector => [...root.querySelectorAll(selector)]))].filter(visible);
  const quantityOf = row => {
    const quantities = [...new Set(query(row, config.quantities).map(el => {
      const value = 'value' in el ? el.value : el.getAttribute('data-quantity') || el.textContent;
      const match = String(value || '').trim().match(/^(\\d+)(?:\\s+un\\.?)?$/i);
      return match ? Number(match[1]) : 0;
    }).filter(value => value > 0))];
    return quantities.length === 1 ? quantities[0] : 0;
  };
  if (config.acuentaDrawerRows) {
    const drawers = query(document, ['[role="dialog"]']).filter(drawer =>
      query(drawer, ['h1']).some(el => el.innerText.trim() === 'Carrito de compras'));
    if (drawers.length !== 1) return null;
    // Each actual row has a generated line ID; the enclosing public test ID
    // exposes the same exact product ID as the PDP slug, not the display name.
    return query(drawers[0], ['[data-testid^="product-cart-"]']).map(row => {
      const wrapper = row.closest('[data-testid^="product-context-provider-"][data-testid$="-productInCart"]');
      const id = wrapper && drawers[0].contains(wrapper)
        ? wrapper.getAttribute('data-testid')?.match(/^product-context-provider-(\\d+)-productInCart$/)?.[1]
        : null;
      return { links: [], productId: id, quantity: quantityOf(row) };
    });
  }
  if (config.semanticSellerRows) {
    const seller = el => /vendido por/i.test(el.innerText || el.getAttribute('aria-label') || '');
    const productLinks = root => query(root, ['a[href]']).filter(a => {
      try { return /^\\/tottus-cl\\/articulo\\/\\d+/i.test(new URL(a.href).pathname); }
      catch { return false; }
    });
    const identity = a => {
      const segments = new URL(a.href).pathname.toLowerCase().split('/').filter(Boolean);
      return segments[2] + ':' + (/^\\d+$/.test(segments[4] || '') ? segments[4] : '');
    };
    const sellerButtons = query(document, ['button[aria-controls]']).filter(seller);
    if (sellerButtons.some(button => button.getAttribute('aria-expanded') === 'false')) return null;
    const regions = [...new Set([
      ...sellerButtons.map(button => document.getElementById(button.getAttribute('aria-controls'))).filter(Boolean).filter(visible),
      ...query(document, ['[role=region][aria-labelledby]', 'section[aria-labelledby]', '[role=region][aria-label]']).filter(region => {
        const label = document.getElementById(region.getAttribute('aria-labelledby'));
        return /vendido por/i.test(label?.textContent || region.getAttribute('aria-label') || '');
      }),
    ])];
    if (!regions.length) return null;
    const observed = new Map();
    for (const region of regions) for (const link of productLinks(region)) {
      const key = identity(link);
      for (let row = link.parentElement, depth = 0; row && row !== region && depth < 10; row = row.parentElement, depth += 1) {
        const links = productLinks(row);
        if (new Set(links.map(identity)).size !== 1) break;
        const quantity = quantityOf(row);
        if (quantity) { observed.set(row, { links: links.map(a => a.href), quantity }); break; }
      }
      if (![...observed.values()].some(row => row.links.some(href => identity({ href }) === key))) {
        observed.set(link, { links: [link.href], quantity: 0 });
      }
    }
    return [...observed.values()].filter((result, index, rows) =>
      result.quantity > 0 || !rows.some((row, i) => i !== index && row.quantity > 0 && identity({ href: row.links[0] }) === identity({ href: result.links[0] })));
  }
  const roots = query(document, config.roots);
  if (!roots.length) return null;
  const allRows = [...new Set(roots.flatMap(root => query(root, config.lines)))];
  return allRows.filter(row => !allRows.some(child => child !== row && row.contains(child))).map(row => ({
    links: query(row, ['a[href]']).map(a => a.href),
    quantity: quantityOf(row),
  }));
`;


/** Only increment an exactly measured PDP quantity, and stop on an unconfirmed click. */
export async function increaseMeasuredQuantity({ target, read, click, wait, attempts = 24, waitForFirst = false }) {
  let current = await read();
  // The aCuenta header can update before the product spinner mounts.
  // While its first quantity is unknown, wait without clicking again.
  for (let i = 1; waitForFirst && current === null && i < attempts; i += 1) {
    await wait();
    current = await read();
  }
  if (!Number.isSafeInteger(current) || current < 1 || current > target) return false;
  while (current < target) {
    if (await read() !== current || !await click()) return false;
    const next = current + 1;
    let confirmed = false;
    for (let i = 0; i < attempts; i += 1) {
      const actual = await read();
      if (actual === next) { confirmed = true; break; }
      if (actual !== null && actual !== current) return false;
      if (i < attempts - 1) await wait();
    }
    if (!confirmed) return false;
    current = next;
  }
  return true;
}
