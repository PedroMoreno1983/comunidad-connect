import { increaseMeasuredQuantity } from './cartVerification.mjs';
import { normalize } from './cartTotal.mjs';

export function failedProductPage(text) {
  return /\b(?:pagina no encontrada|page not found|lo sentimos|algo salio mal|no pudimos (?:encontrar|cargar) (?:esta |la |el )?(?:pagina|producto)|no encontramos (?:esta |la |el )?(?:pagina|producto)|ocurrio un error)\b/.test(normalize(text));
}

// Selenium serializes this function into the page. Limit controls to the
// requested product, never to the first recommendation or promoted result.
export function readLiderControls(code, listing) {
  if (!['https://www.lider.cl', 'https://lider.cl', 'https://super.lider.cl'].includes(location.origin)) return null;
  const visible = el => el.getClientRects().length > 0;
  const matchesCode = href => {
    try {
      const u = new URL(href);
      return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
        ['www.lider.cl', 'lider.cl', 'super.lider.cl'].includes(u.hostname) &&
        u.pathname.startsWith('/ip/') && u.pathname.replace(/\/$/, '').split('/').pop() === code;
    } catch { return false; }
  };
  const main = document.querySelector('main') || document.body;
  const cardSelector = '[data-item-id],[data-testid="list-view"],[data-testid="grid-view"],[data-automation-id="product-tile"]';
  let root = main;
  if (listing) {
    if (!location.pathname.startsWith('/search')) return null;
    const link = [...main.querySelectorAll('a[href]')].find(a => visible(a) && matchesCode(a.href));
    root = link?.closest(cardSelector);
    if (!root || [...root.querySelectorAll('a[href*="/ip/"]')].some(a => !matchesCode(a.href))) return null;
  } else {
    if (!matchesCode(location.href) || !main.querySelector('h1')) return null;
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical && !matchesCode(canonical.href)) return null;
  }
  const candidates = selector => [...root.querySelectorAll(selector)].filter(el => {
    if (!visible(el)) return false;
    const card = el.closest(cardSelector);
    return listing || !card || card.getAttribute('data-item-id') === code;
  });
  const one = selector => {
    const buttons = candidates(selector);
    return buttons.length === 1 && !buttons[0].disabled ? buttons[0] : null;
  };
  const plus = one('button[aria-label*="Aumentar" i],button[aria-label*="Agregar otro" i],button[data-testid*="increment"]');
  const hasStepper = plus || candidates('button[aria-label*="Reducir" i],button[aria-label*="Disminuir" i]').length;
  const numbers = candidates('input[aria-label*="Cantidad" i],[data-testid*="quantity"] input,[data-automation-id="quantity"],[data-testid="item-quantity"]')
    .map(el => (el.value || el.textContent || '').trim()).filter(value => /^\d+$/.test(value)).map(Number);
  const quantity = numbers.length && new Set(numbers).size === 1 ? numbers[0] : null;
  const add = !hasStepper && quantity === null ? one('button[data-automation-id="atc"]') : null;
  return add || plus || quantity !== null ? { add, plus, quantity } : null;
}

export async function loadLiderProduct(item, io) {
  const code = new URL(item.productUrl).pathname.replace(/\/$/, '').split('/').pop();
  if (!/^\d+$/.test(code) || (item.sku && item.sku !== code)) return 'missing';
  for (const listing of [false, true]) {
    if (listing) {
      io.fallback();
      await io.navigate('https://www.lider.cl/search?q=' + encodeURIComponent(item.name));
    } else await io.navigate(item.productUrl);
    let controls;
    for (let poll = 0; poll < 14; poll++) {
      const state = await io.state();
      if (state === 'blocked') { await io.challenge(); continue; }
      if (state === 'error') break;
      controls = await io.read(code, listing);
      if (controls) break;
      await io.wait();
    }
    if (!controls) continue;
    // Once a click is attempted, do not try a second route. A slow response
    // must never translate into a second Add.
    const fresh = async () => {
      const state = await io.state();
      if (state === 'blocked') { await io.challenge(); return null; }
      return state === 'error' ? null : io.read(code, listing);
    };
    let initial = false;
    if (controls.add) {
      const current = await fresh();
      if (!current?.add || !await io.click(current.add)) return 'review';
      initial = true;
    }
    let measured;
    const complete = await increaseMeasuredQuantity({
      target: item.quantity, waitForFirst: initial,
      read: async () => { measured = (await fresh())?.quantity ?? null; return measured; },
      click: async () => {
        const current = await fresh();
        return current?.plus && current.quantity === measured && io.click(current.plus);
      },
      wait: io.wait,
    });
    return complete ? 'measured' : 'review';
  }
  return 'missing';
}
