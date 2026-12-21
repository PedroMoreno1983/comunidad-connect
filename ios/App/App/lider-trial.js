// Runs only in the dedicated shopping WebView. No credentials, cookies or HTML leave the page.
(function inspect(sku, step, previous) {
  if (location.origin !== 'https://www.lider.cl') return 'stop';
  if (/robot or human|verifica que eres|mant[eé]n presionado|captcha/i.test(document.title+' '+(document.body?.innerText || '')) ||
      location.pathname.startsWith('/blocked') || document.querySelector('iframe[src*="captcha"]')) return 'challenge';
  const visible = element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible';
  const stepper = '[data-testid="quantity-stepper"],[data-automation-id="quantity-stepper"]';
  const inc = 'button[data-testid="quantity-stepper-inc-button"],button[data-automation-id="quantity-stepper-inc-button"],button[aria-label^="Aumentar las unidades" i]';
  const quantity = scope => {
    const steppers = [...scope.querySelectorAll(stepper)].filter(visible);
    if (steppers.length > 1) return null;
    if (steppers.length === 1) scope = steppers[0];
    const fields = [...scope.querySelectorAll('input[aria-label*="cantidad" i], [data-testid*="quantity"] input, [data-automation-id="quantity"], [data-testid="item-quantity"]')].filter(visible);
    const values = fields.map(el => (el.value || el.textContent || '').trim());
    for (const el of [...scope.querySelectorAll('[data-testid="quantity-label"],[data-automation-id="quantity-label"],button[aria-label]')].filter(visible)) {
      const label = el.getAttribute('aria-label')?.match(/Cantidad actual de\s+(\d+)\s*$/i);
      if (label) values.push(label[1]);
      else if (el.tagName !== 'BUTTON') values.push(el.textContent.trim());
    }
    return values.length && new Set(values).size === 1 && /^\d+$/.test(values[0]) ? Number(values[0]) : null;
  };
  if (step === 'cart') {
    if (!/^\/cart\/?$/.test(location.pathname)) return 'stop';
    const links = [...document.querySelectorAll('a[href*="/ip/"]')].filter(a =>
      visible(a) && a.origin === location.origin && a.pathname.replace(/\/$/, '').endsWith('/' + sku)
    );
    const rows = new Set();
    const labels = [];
    for (const link of links) {
      const label = link.getAttribute('aria-label')?.match(/,\s*(\d+)\s+en el carro\s*$/i);
      let row = link.closest('[data-testid="cart-item"],[data-automation-id="cart-item"],[data-testid="cart-list-item"]');
      if (!row && label) {
        row = link.parentElement;
        while (row && row !== document.body && !row.querySelector(stepper)) row = row.parentElement;
        if (!row || row === document.body) return 'unknown';
      }
      if (!row) continue;
      if ([...row.querySelectorAll('a[href*="/ip/"]')].some(a=>visible(a) && !a.pathname.replace(/\/$/, '').endsWith('/'+sku))) return 'unknown';
      if (label) labels.push(Number(label[1]));
      rows.add(row.querySelector(stepper) || row);
    }
    if (rows.size !== 1) return 'unknown';
    const count = quantity([...rows][0]);
    if (labels.some(n=>n!==count)) return 'unknown';
    return count === null ? 'unknown' : String(count);
  }
  if (!location.pathname.startsWith('/ip/') || !location.pathname.replace(/\/$/, '').endsWith('/' + sku)) return 'stop';
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical && new URL(canonical.href).pathname.replace(/\/$/, '').split('/').pop() !== sku) return 'stop';
  if (!document.querySelector('main h1') || /lo sentimos|página no encontrada/i.test(document.body.innerText)) return 'stop';
  const boxes = [...document.querySelectorAll('[data-testid="buy-box"],[data-testid="buybox"],[data-automation-id="buybox"],[data-testid="add-to-cart-section"]')].filter(visible);
  const soldOut = scope => /^(agotado|sin stock|producto agotado|no disponible)[.!]?$/im.test(
    (scope.innerText || scope.textContent || '').trim());
  if (!boxes.length && step === 'add' && !previous) {
    const badges = [...document.querySelectorAll('button:disabled,[role="status"],span,p,div')].filter(el =>
      !el.childElementCount && soldOut(el) && visible(el) && !el.closest('article,aside,[data-testid*="recommend"]'));
    if (badges.some(el => {
      const owner = el.closest('[data-item-id]');
      if (owner) return owner.getAttribute('data-item-id') === sku;
      const bottom = el.getBoundingClientRect().bottom;
      return bottom >= innerHeight - 90 && bottom <= innerHeight;
    })) return 'unavailable';
  }
  if (boxes.length !== 1) return boxes.length === 0 ? 'pending' : 'unknown';
  const box = boxes[0];
  const owner = box.closest('[data-item-id]');
  if (owner && owner.getAttribute('data-item-id') !== sku) return 'stop';
  const count = quantity(box);
  if (step === 'read') return count === null ? 'unknown' : String(count);
  if (!previous && count === null && soldOut(box)) return 'unavailable';
  if (previous === 0 && !box.querySelector('button[data-automation-id="atc"]') && !box.querySelector(stepper))
    return 'pending';
  const selector = previous === 0 ? 'button[data-automation-id="atc"]' :
    inc + ',button[aria-label*="Aumentar" i],button[aria-label*="Agregar otro" i],button[data-testid*="increment"]';
  if (step !== 'add' || (previous === 0 ? count !== null || box.querySelector('input,button[data-testid*="increment"]') : count !== previous)) return 'stop';
  if (previous === 0 && box.querySelector(stepper)) return 'stop';
  const controls = [...(box.querySelector(stepper) || box).querySelectorAll(selector)].filter(visible);
  if (controls.length !== 1 || controls[0].disabled || controls[0].getAttribute('aria-disabled') === 'true') return 'stop';
  controls[0].click();
  return 'clicked';
})
