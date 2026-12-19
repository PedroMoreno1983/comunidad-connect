import { Browser, Builder, By } from 'selenium-webdriver';
import { RepeatedCheck, requestCheck, stopAtCheck } from './liderSession.mjs';
import { failedProductPage, loadLiderProduct, readLiderControls } from './liderProduct.mjs';
import chrome from 'selenium-webdriver/chrome.js';
import { normalize, parseCartTotal } from './cartTotal.mjs';
import { CART_ROWS_SCRIPT, LIDER_CART_LINKS_SCRIPT, increaseMeasuredQuantity, officialProductKey, unimarcCartState, verifyCartRows, verifyLiderCart, verifyDirectCart, verifyVtexItems } from './cartVerification.mjs';

const BLOCKED_TEXT = [
  'robot or human',
  'robot o humano',
  'confirma que eres humano',
  'verifica que eres humano',
  'verifica que eres una persona',
  'confirm that you are human',
  'activate and hold',
  'verificacion de seguridad',
  'verificación de seguridad',
  'security verification',
  'just a moment',
  'verifying you are human',
  'verificando que eres humano',
  'checking your browser',
  'review the security of your connection',
  'revisando la seguridad de tu conexion',
];

const UNAVAILABLE_TEXT = [
  'el producto que estas buscando ya no esta disponible',
  'el producto que estás buscando ya no está disponible',
  'este producto no se encuentra disponible en el momento',
  'este producto no esta disponible',
  'este producto no está disponible',
  'producto no disponible',
  'producto agotado',
  'sin stock',
  'justo se agoto',
  'se agoto justo',
];

const INTERVENTION_TEXT = [
  'ingresa tu ubicacion',
  'ingresa tu ubicación',
  'ingresa tu direccion',
  'ingresa tu dirección',
  'selecciona tu comuna',
  'selecciona una comuna',
  'como quieres recibir tu compra',
  'cómo quieres recibir tu compra',
  'elige un metodo de entrega',
  'elige un método de entrega',
  'elige un modo de entrega',
  'inicia sesion',
  'inicia sesión',
  'ingresa a tu cuenta',
];

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const ITEM_PACING_MS = 4_000;

/** Mismos valores que compose.yaml le da al contenedor del navegador. */
async function seleniumReady(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4_000);
  try {
    const response = await fetch(`${url.replace(/\/+$/, '')}/status`, { signal: controller.signal });
    const payload = await response.json();
    return response.ok && payload?.value?.ready === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function createDriver(webDriverUrl) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline && !await seleniumReady(webDriverUrl)) await sleep(1_000);

  const options = new chrome.Options();
  options.addArguments(
    '--lang=es-CL',
    '--disable-features=OptimizationHints,PasswordManagerOnboarding,Translate',
    '--disable-search-engine-choice-screen',
    '--no-default-browser-check',
    '--no-first-run',
    // Que la ventana llene la pantalla remota. Flotando sobre un escritorio
    // vacio se ve como si uno estuviera mirando el computador de otra persona,
    // y nadie mete su compra ahi. Llenando el marco se lee como lo que es: un
    // navegador que Convive maneja para ti.
    // Kiosco: sin pestanas, sin barra de direcciones, sin botones de ventana.
    // Flotando con su marco sobre un escritorio vacio, la sesion se leia como el
    // computador de otra persona y nadie mete su compra ahi. El dominio del
    // supermercado se muestra en la cabecera de Convive, que la tienda no puede
    // falsificar, asi que no se pierde la senal de en que sitio se esta.
    // Kiosco y nada mas. `--start-maximized` y `--window-size` piden una ventana
    // con medidas, que es lo contrario de pantalla completa: entre las dos
    // ordenes gana la ultima y el kiosco se pierde.
    '--kiosk',
  );
  options.setUserPreferences({
    'credentials_enable_service': false,
    'profile.password_manager_enabled': false,
    'profile.default_content_setting_values.notifications': 2,
  });

  const driver = await new Builder()
    .forBrowser(Browser.CHROME)
    .setChromeOptions(options)
    .usingServer(webDriverUrl)
    .build();
  await driver.manage().setTimeouts({ implicit: 0, pageLoad: 60_000, script: 15_000 });

  await warnIfBrowserChromeVisible(driver);
  return driver;
}

/**
 * El kiosco se pierde en silencio: la sesion sigue funcionando, solo se ve mal.
 * Medir el alto de las barras deja el sintoma en los logs en vez de esperar a
 * que alguien mande una captura.
 */
const EXPECTED_CHROME_HEIGHT = 80;

async function warnIfBrowserChromeVisible(driver) {
  try {
    const height = await driver.executeScript(
      'return window.outerHeight - window.innerHeight;',
    );
    if (Number(height) > EXPECTED_CHROME_HEIGHT) {
      console.warn(`[cart] la ventana no quedo en kiosco: ${height} px de barras`);
    }
  } catch {
    // Medir es opcional; que falle no puede tumbar una sesion de compra.
  }
}

async function navigate(driver, url) {
  try {
    await driver.get(url);
  } catch (error) {
    const current = await driver.getCurrentUrl().catch(() => '');
    if (!current || current === 'data:,') throw error;
  }
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const state = await driver.executeScript('return document.readyState').catch(() => '');
    if (state === 'interactive' || state === 'complete') break;
    await sleep(250);
  }
  await sleep(1_500);
}

async function bodyText(driver) {
  return normalize(await driver.executeScript(`
    const body = document.body ? document.body.innerText : '';
    return (document.title || '') + '\\n' + body;
  `).catch(() => ''));
}

function containsAny(text, values) {
  return values.some(value => text.includes(normalize(value)));
}

async function firstVisible(driver, selectors) {
  for (const selector of selectors) {
    let elements = [];
    try {
      elements = await driver.findElements(By.css(selector));
    } catch {
      continue;
    }
    for (const element of elements) {
      const visible = await element.isDisplayed().catch(() => false);
      const enabled = visible && await element.isEnabled().catch(() => false);
      if (enabled) return element;
    }
  }
  return null;
}

async function productAddButton(driver, config) {
  const known = await firstVisible(driver, config.addSelectors);
  if (known || !config.publicAddLabel) return known;
  // A merchant may expose the public action only by its visible accessible
  // label. Only one exact match on the PDP is safe to select, not a related card.
  const candidates = await driver.findElements(By.css('main button')).catch(() => []);
  const matches = [];
  const expected = normalize(config.publicAddLabel);
  for (const candidate of candidates) {
    if (!await candidate.isDisplayed().catch(() => false) || !await candidate.isEnabled().catch(() => false)) continue;
    const label = (await candidate.getAttribute('aria-label').catch(() => null)) || (await candidate.getText().catch(() => ''));
    if (normalize(label).trim() === expected) matches.push(candidate);
    if (matches.length > 1) return null;
  }
  return matches[0] || null;
}

async function settledPageText(driver, config) {
  const deadline = Date.now() + 25_000;
  let text = await bodyText(driver);
  while (Date.now() < deadline) {
    if (containsAny(text, UNAVAILABLE_TEXT) || containsAny(text, BLOCKED_TEXT)) return text;
    if (await productAddButton(driver, config) || await productQuantity(driver, config) !== null) return text;
    await sleep(750);
    text = await bodyText(driver);
  }
  return text;
}

async function nativeClick(driver, element) {
  await driver.executeScript('arguments[0].scrollIntoView({block:"center",inline:"center"})', element).catch(() => undefined);
  await sleep(200);
  const reachable = await driver.executeScript(`
    const element = arguments[0];
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return top === element || element.contains(top);
  `, element).catch(() => false);
  // Nunca hagas clic por debajo de un diálogo ni de una verificación.
  if (!reachable) return false;
  try {
    await element.click();
    return true;
  } catch {
    return false;
  }
}

async function signature(driver, selectors) {
  return driver.executeScript(`
    const selectors = arguments[0];
    const visible = element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 1 && rect.height > 1 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    return selectors.flatMap(selector => {
      try { return [...document.querySelectorAll(selector)]; } catch { return []; }
    }).filter(visible).map(element => [
      element.getAttribute('aria-label') || '',
      element.getAttribute('title') || '',
      'value' in element ? element.value : '',
      element.textContent || '',
    ].join('|').replace(/\\s+/g, ' ').trim()).join('::');
  `, selectors).catch(() => '');
}

async function cartSignature(driver, config) {
  const [cart, quantity] = await Promise.all([
    signature(driver, config.cartSelectors),
    signature(driver, config.quantitySelectors),
  ]);
  return `${cart}##${quantity}`;
}

async function waitForSignatureChange(driver, config, before, timeout = 9_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const after = await cartSignature(driver, config);
    if (after && after !== before) return true;
    await sleep(350);
  }
  return false;
}

async function addExtraQuantity(driver, config, missing) {
  for (let index = 0; index < missing; index += 1) {
    if (containsAny(await bodyText(driver), BLOCKED_TEXT)) return false;
    const plus = await firstVisible(driver, config.plusSelectors);
    if (!plus || !await nativeClick(driver, plus)) return false;
    await sleep(650);
  }
  return true;
}

async function productQuantity(driver, config) {
  return driver.executeScript(`
    const visible = el => { const r = el.getBoundingClientRect(); return r.height > 1 && r.width > 1; };
    const quantities = [...new Set(arguments[0].flatMap(selector => [...document.querySelectorAll(selector)].filter(visible).map(el => {
      const value = 'value' in el ? el.value : el.getAttribute('data-quantity') || el.textContent;
      const m = String(value || '').trim().match(/^(\\d+)(?:\\s+un\\.?)?$/i);
      return m ? Number(m[1]) : 0;
    } )).filter(q => q > 0))];
    return quantities.length === 1 ? quantities[0] : null;
  `, config.quantitySelectors).catch(() => null);
}

async function automaticItemAttempt(driver, config, item, allowInitialClick) {
  const text = await settledPageText(driver, config);
  if (containsAny(text, BLOCKED_TEXT)) return { kind: 'blocked' };
  if (containsAny(text, UNAVAILABLE_TEXT)) return { kind: 'unavailable' };

  // The quantity control can be absent or ambiguous (e.g. recommendations).
  const store = 'aCuenta';
  const expectedKey = config.verifyPdpIncrement ? officialProductKey(store, item.productUrl, config.hosts) : '';
  const onExpectedPdp = async () => expectedKey && await driver.getCurrentUrl()
    .then(url => officialProductKey(store, url, config.hosts) === expectedKey).catch(() => false);
  const measuredQuantity = async () => await onExpectedPdp() && !containsAny(await bodyText(driver), BLOCKED_TEXT)
    ? productQuantity(driver, config)
    : null;
  const increaseToTarget = (waitForFirst = false) => increaseMeasuredQuantity({
    waitForFirst,
    target: item.quantity,
    read: measuredQuantity,
    click: async () => {
      if (!await onExpectedPdp() || containsAny(await bodyText(driver), BLOCKED_TEXT)) return false;
      const plus = await firstVisible(driver, config.plusSelectors);
      return plus ? nativeClick(driver, plus) : false;
    },
    wait: () => sleep(350),
  });
  const present = config.verifyPdpIncrement ? await measuredQuantity() : await productQuantity(driver, config);
  if (present !== null) {
    if (config.verifyPdpIncrement) return { kind: await increaseToTarget() ? 'check' : 'manual' };
    if (present >= item.quantity) return { kind: 'check' };
    const completed = await addExtraQuantity(driver, config, item.quantity - present);
    return completed ? { kind: 'check' } : { kind: 'manual' };
  }
  if (!allowInitialClick || (config.verifyPdpIncrement && !await onExpectedPdp()) || await firstVisible(driver, config.inCartSelectors || [])) return { kind: 'manual' };

  const add = await productAddButton(driver, config);
  if (!add) return { kind: containsAny(text, INTERVENTION_TEXT) ? 'intervention' : 'manual' };
  const before = await cartSignature(driver, config);
  if (!await nativeClick(driver, add)) return { kind: 'intervention' };
  if (!await waitForSignatureChange(driver, config, before)) {
    const after = await bodyText(driver);
    if (containsAny(after, BLOCKED_TEXT)) return { kind: 'blockedAfterClick' };
    const dialog = normalize(await driver.executeScript(`
      return [...document.querySelectorAll('[role=dialog], dialog[open], [aria-modal=true]')].flatMap(el => {
        const rect = el.getBoundingClientRect(); return rect.height > 1 && rect.width > 1 ? [el.innerText] : [];
      }).join(' ');
    `).catch(() => ''));
    return { kind: containsAny(dialog, INTERVENTION_TEXT) ? 'deliveryAfterClick' : 'unconfirmed' };
  }
  if (config.verifyPdpIncrement) return { kind: await increaseToTarget(true) ? 'check' : 'manual' };
  if (item.quantity > 1) {
    const now = await productQuantity(driver, config);
    if (now === null || now > item.quantity || !await addExtraQuantity(driver, config, item.quantity - now)) {
      return { kind: 'manual' };
    }
  }
  return { kind: 'check' };
}

async function processManagedItem(driver, session, hooks, item) {
  const key = officialProductKey(session.store, item.productUrl, session.config.hosts);
  if (!key) return { detail: 'No encontramos la ficha exacta de la tienda. Agrega este producto desde Convive o en la tienda.' };
  await navigate(driver, item.productUrl);
  let allowInitialClick = true;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    hooks.assertOpen();
    const currentKey = officialProductKey(session.store, await driver.getCurrentUrl().catch(() => ''), session.config.hosts);
    const pageText = await bodyText(driver);
    const result = currentKey === key
      ? await automaticItemAttempt(driver, session.config, item, allowInitialClick)
      : { kind: containsAny(pageText, BLOCKED_TEXT) ? 'blocked' : 'intervention' };
    if (result.kind === 'check') return { detail: 'Carga intentada; comprobando producto y cantidad en el carro.' };
    if (result.kind === 'unavailable') return { detail: 'Producto sin stock; vuelve a Convive para elegir un reemplazo.' };

    const block = result.kind === 'blocked' || result.kind === 'blockedAfterClick';
    const delivery = result.kind === 'intervention' || result.kind === 'deliveryAfterClick';
    const detail = block
      ? 'La tienda pide una verificación humana. Si puedes completarla en el visor, pulsa Continuar. Convive no la resuelve.'
      : delivery
        ? 'La tienda puede necesitar elegir entrega, ubicación o iniciar sesión. Completa ese paso en el visor y pulsa Continuar.'
        : `No pudimos comprobar la carga. Si la ficha permite agregar, confirma ${item.quantity} unidades del producto y pulsa Continuar.`;
    if (!await hooks.waitForUser(detail)) hooks.assertOpen();
    // If a click may already have changed the cart, don't repeat it blindly.
    // The user can inspect/complete the product directly and final proof comes
    // from the retailer's cart, not from clicks.
    if (['unconfirmed', 'manual', 'blockedAfterClick'].includes(result.kind)) return { detail: 'Revisando el carro después de tu intervención.' };
    // A delivery prompt on aCuenta/Tottus occurs before the cart changes. The
    // next pass still checks the PDP quantity before performing any click.
    if (result.kind === 'deliveryAfterClick') allowInitialClick = false;
    const after = officialProductKey(session.store, await driver.getCurrentUrl().catch(() => ''), session.config.hosts);
    if (after !== key && !containsAny(await bodyText(driver), BLOCKED_TEXT)) await navigate(driver, item.productUrl);
  }
  return { detail: 'No fue posible comprobar este producto en el carro.' };
}

async function readPublishedCart(driver, mode) {
  if (mode !== 'vtex' && mode !== 'shopify') return null;
  const endpoint = mode === 'vtex' ? '/api/checkout/pub/orderForm' : '/cart.js';
  return driver.executeAsyncScript(`
    const endpoint = arguments[0];
    const done = arguments[arguments.length - 1];
    fetch(endpoint, { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(response => response.ok ? response.json() : null)
      .then(payload => done(payload))
      .catch(() => done(null));
  `, endpoint).catch(() => null);
}

async function directCartVerified(driver, session) {
  return verifyDirectCart(session.directCartUrl, session.config.cartMode, await readPublishedCart(driver, session.config.cartMode));
}

async function processDirectCart(driver, session, hooks) {
  await navigate(driver, session.directCartUrl);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    hooks.assertOpen();
    if (await directCartVerified(driver, session)) return true;
    const text = await bodyText(driver);
    const detail = containsAny(text, BLOCKED_TEXT)
      ? 'La tienda pide una verificación humana. Complétala y continúa.'
      : 'Revisa ubicación o inicio de sesión; aún no pudimos confirmar el carro y sus cantidades.';
    if (!await hooks.waitForUser(detail)) hooks.assertOpen();
    if (await directCartVerified(driver, session)) return true;
    // Reopening an add URL can duplicate products already present.
  }
  return false;
}

async function readCartTotal(driver) {
  return parseCartTotal(await bodyText(driver));
}

async function openCart(driver, config) {
  if (config.cartRows?.acuentaDrawerRows
      && Array.isArray(await driver.executeScript(CART_ROWS_SCRIPT, config.cartRows).catch(() => null))) return true;
  const button = config.openCartSelectors
    ? await firstVisible(driver, config.openCartSelectors)
    : null;
  if (button && await nativeClick(driver, button)) {
    await sleep(750);
    return true;
  }
  // Unimarc opens the cart from its header with the current guest/session
  // context. An invented direct URL lands on a 404 and hides the visible PDP.
  if (config.cartRows?.acuentaDrawerRows || !config.cartUrl) return false;
  return navigate(driver, config.cartUrl).then(() => true, () => false);
}

async function expandCartSections(driver, config) {
  if (!config.cartSectionSelector) return;
  const sections = await driver.findElements(By.css(config.cartSectionSelector)).catch(() => []);
  for (const section of sections.slice(0, 10)) {
    // The Tottus public cart groups line items by seller, initially collapsed.
    const label = normalize(await section.getText().catch(() => ''));
    if (label.includes('vendido por') && await section.isDisplayed().catch(() => false)) await nativeClick(driver, section);
  }
}

async function readManagedCart(driver, session) {
  const { store, config, items } = session;
  const onStore = await driver.getCurrentUrl().then(url => {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.port && config.hosts.includes(parsed.hostname);
  }).catch(() => false);
  if (!onStore || containsAny(await bodyText(driver), BLOCKED_TEXT)) return null;
  await expandCartSections(driver, config);
  if (store === 'Lider') {
    const links = await driver.executeScript(LIDER_CART_LINKS_SCRIPT).catch(() => null);
    if (Array.isArray(links)) return verifyLiderCart(items, links);
  }
  if (config.cartMode === 'vtex') {
    const result = verifyVtexItems(items, await readPublishedCart(driver, 'vtex'));
    if (result?.complete || !config.cartRows) return result;
  }
  if (config.cartRows) {
    if (!config.openCartSelectors && !await driver.getCurrentUrl().then(
      url => new URL(url).pathname.replace(/\/$/, '') === new URL(config.cartUrl).pathname.replace(/\/$/, ''),
    ).catch(() => false)) return null;
    const rows = await driver.executeScript(CART_ROWS_SCRIPT, config.cartRows).catch(() => null);
    return verifyCartRows(store, config.hosts, items, rows);
  }
  return null;
}

export async function runCartAutomation(driver, session, hooks) {
  try {
    await fillCart(driver, session, hooks);
  } catch (error) {
    if (!(error instanceof RepeatedCheck)) throw error;
    stopAtCheck(session, hooks);
  }
}

async function fillCart(driver, session, hooks) {
  if (session.directCartUrl) {
    hooks.update({
      status: 'loading',
      current: 0,
      detail: `Abriendo y verificando el carro de ${session.store}…`,
    });
    const confirmed = await processDirectCart(driver, session, hooks);
    hooks.update({
      status: confirmed && session.missingItems.length === 0 ? 'ready' : 'partial',
      current: session.total,
      added: confirmed ? session.plannedCount : 0,
      failed: confirmed ? 0 : session.plannedCount,
      detail: confirmed
        ? `Carro verificado con ${session.plannedCount} productos. Revísalo antes de pagar.`
        : 'El carro quedó abierto, pero no pudimos verificar automáticamente todos los productos.',
    });
    return;
  }

  let missed = 0;
  for (let index = 0; index < session.items.length; index += 1) {
    hooks.assertOpen();
    const item = session.items[index];
    hooks.update({
      status: 'loading',
      current: index + 1,
      itemName: item.name,
      detail: `Preparando producto ${index + 1} de ${session.items.length}…`,
    });
    if (index > 0) await sleep(ITEM_PACING_MS);
    if (session.store === 'Lider') {
      const state = async () => {
        hooks.assertOpen();
        const text = await bodyText(driver);
        const path = await driver.getCurrentUrl().then(url => new URL(url).pathname).catch(() => '');
        if (path === '/blocked' || containsAny(text, BLOCKED_TEXT)) return 'blocked';
        return failedProductPage(text) ? 'error' : 'ok';
      };
      const result = await loadLiderProduct(item, {
        state,
        navigate: url => navigate(driver, url),
        fallback: () => {
          session.metrics.searches++;
          hooks.update({ detail: 'Ficha sin controles disponibles. Buscando el mismo código en Líder…' });
        },
        challenge: () => requestCheck(session, hooks, async () => (await state()) === 'blocked',
          'Completa la verificación de Líder y pulsa Continuar una vez. Si se repite, detendremos la carga.'),
        read: (code, listing) => driver.executeScript(readLiderControls, code, listing).catch(() => null),
        click: element => nativeClick(driver, element),
        wait: () => sleep(450),
      });
      if (result === 'missing') {
        missed++;
        session.metrics.unresolved++;
        hooks.update({ detail: 'No se encontró la ficha exacta con opción de compra. Producto pendiente.' });
      } else {
        hooks.update({ detail: 'Pendiente de confirmación en el carro de Líder.' });
      }
      continue;
    }
    const result = await processManagedItem(driver, session, hooks, item);
    hooks.update({ detail: result.detail });
  }

  hooks.assertOpen();
  if (missed && missed === session.items.length) {
    hooks.update({
      status: 'partial', itemName: '', failed: missed,
      missingItems: [...new Set([...session.missingItems, ...session.items.map(item => item.name)])],
      detail: 'Líder no mostró fichas comprables para estos códigos. Revisa la ubicación de entrega y usa la búsqueda de Convive.',
    });
    return;
  }
  const storefrontCartOnly = session.config.storefrontCartOnly;
  let opened = await openCart(driver, session.config);
  let proof = null;
  let storefrontState = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    hooks.assertOpen();
    const visible = await bodyText(driver);
    storefrontState = storefrontCartOnly ? unimarcCartState(visible) : '';
    if (storefrontState === 'not-found') break;
    if (containsAny(visible, BLOCKED_TEXT)) {
      if (session.store === 'Lider') {
        await requestCheck(session, hooks, async () => containsAny(await bodyText(driver), BLOCKED_TEXT),
          'Completa la verificación de Líder y pulsa Continuar para revisar el carro.');
        continue;
      }
      if (!await hooks.waitForUser('La tienda pide una verificación humana para mostrar el carro. Complétala si puedes y pulsa Continuar.')) hooks.assertOpen();
      continue;
    }
    if (storefrontCartOnly && (!opened || storefrontState === 'guest-or-sign-in')) {
      const detail = storefrontState === 'guest-or-sign-in'
        ? 'Unimarc pide entrar o continuar como invitado. Elige esa opción en la tienda y pulsa Continuar cuando el carro esté visible.'
        : 'Abre el carro con el ícono de la esquina superior derecha de Unimarc. Pulsa Continuar cuando veas los productos.';
      if (!await hooks.waitForUser(detail)) {
        hooks.assertOpen();
        break;
      }
      opened = true;
      continue;
    }
    proof = await readManagedCart(driver, session).catch(() => null);
    if (proof?.complete) break;
    if (attempt < 4) await sleep(650);
  }
  const previouslyMissing = session.missingItems;
  session.cartTotal = await readCartTotal(driver).catch(() => 0);
  session.added = proof?.verified ?? 0;
  session.failed = session.items.length - session.added;
  session.missingItems = [...new Set([
    ...previouslyMissing,
    ...(proof?.missingItems ?? session.items.map(item => item.name)),
    ...((proof?.unexpectedProducts.length ?? 0) > 0 ? ['El carro contiene productos no solicitados.'] : []),
  ])];
  const verified = proof?.complete && previouslyMissing.length === 0;
  if (session.metrics) {
    session.metrics.checked += session.items.length;
    session.metrics.verified += session.added;
    session.metrics.excess += proof?.excess ?? 0;
    if (verified) session.metrics.completed++;
  }
  hooks.update({
    status: verified ? 'ready' : 'partial',
    current: session.total,
    itemName: '',
    cartTotal: session.cartTotal,
    detail: storefrontState === 'not-found'
      ? 'Unimarc devolvió un error 404 al abrir el carro. No volvimos a agregar productos. Revisa tu lista en Convive; no se hizo ninguna compra.'
      : verified
      ? `Productos y cantidades verificados: ${session.added}. Confirma despacho y precio antes de pagar.`
      : 'Revisa el carro de la tienda: no pudimos comprobar todos los productos y cantidades. No se ha hecho ninguna compra.',
  });
}
