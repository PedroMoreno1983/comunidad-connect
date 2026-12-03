import test from 'node:test';
import assert from 'node:assert/strict';
import { CART_ROWS_SCRIPT, officialProductKey, unimarcCartState, verifyCartRows, verifyDirectCart, verifyLiderCart, verifyVtexItems } from '../src/cartVerification.mjs';
import { STORE_CONFIGS } from '../src/stores.mjs';

test('Unimarc uses the storefront cart control and never the broken direct path', () => {
  assert.equal(STORE_CONFIGS.Unimarc.cartUrl, undefined);
  assert.equal(STORE_CONFIGS.Unimarc.storefrontCartOnly, true);
  assert.ok(STORE_CONFIGS.Unimarc.openCartSelectors.length > 0);
});

test('Unimarc distinguishes a storefront error or guest prompt from its usual header', () => {
  assert.equal(unimarcCartState('¡Hola! Inicia sesión · Ooops.. 404'), 'not-found');
  assert.equal(unimarcCartState('Iniciar sesión o registrarse · Continuar como invitado'), 'guest-or-sign-in');
  assert.equal(unimarcCartState('¡Hola! Inicia sesión · Arroz 404 g'), 'unobstructed');
});

const item = { name: 'Leche', productUrl: 'https://super.lider.cl/ip/leche/00123', quantity: 2 };
test('verifies the actual product and quantity, deduplicating image/title links', () => {
  const link = { href: 'https://super.lider.cl/ip/seort/00123', label: 'Leche, 2 en el carro' };
  assert.equal(verifyLiderCart([item], [link, link]).complete, true);
});
test('refuses wrong products, wrong quantities and login pages', () => {
  for (const links of [[], [{ href: item.productUrl, label: 'Leche, 1 en el carro' }], [{ href: 'https://super.lider.cl/ip/otra/999', label: 'Otra, 2 en el carro' }]]) {
    const result = verifyLiderCart([item], links);
    assert.equal(result.complete, false);
    assert.equal(result.verified, 0);
    assert.deepEqual(result.missingItems, ['Leche']);
  }
});
test('adds requested quantities for repeated products', () => {
  assert.equal(verifyLiderCart([item, item], [{ href: item.productUrl, label: 'Leche, 4 en el carro' }]).complete, true);
});

test('refuses a cart that also contains an unrequested product', () => {
  const result = verifyLiderCart([item], [
    { href: item.productUrl, label: 'Leche, 2 en el carro' },
    { href: 'https://super.lider.cl/ip/otra/999', label: 'Otra, 1 en el carro' },
  ]);
  assert.equal(result.complete, false);
  assert.deepEqual(result.unexpectedProducts, ['999']);
});

test('verifies every VTEX SKU, seller and quantity from the direct URL', () => {
  const url = 'https://store.example/checkout/cart/add?sku=1&qty=2&seller=1&sku=2&qty=1&seller=5';
  const items = [
    { id: '1', quantity: 2, seller: '1', availability: 'available' },
    { id: '2', quantity: 1, seller: '5', availability: 'available' },
  ];
  assert.equal(verifyDirectCart(url, 'vtex', { items }), true);
  assert.equal(verifyDirectCart(url, 'vtex', { items: [{ ...items[0], quantity: 1 }, items[1]] }), false);
  assert.equal(verifyDirectCart(url, 'vtex', { items: [items[0]] }), false);
  assert.equal(verifyDirectCart(url, 'vtex', { items: [...items, { id: '3', quantity: 1, seller: '1', availability: 'available' }] }), false);
  assert.equal(verifyDirectCart(url, 'vtex', { items: [{ ...items[0], availability: 'unavailable' }, items[1]] }), false);
});

test('verifies every Shopify variant and quantity from the direct URL', () => {
  const url = 'https://store.example/cart/10:2,20:1';
  const items = [{ variant_id: 10, quantity: 2 }, { variant_id: 20, quantity: 1 }];
  assert.equal(verifyDirectCart(url, 'shopify', { items }), true);
  assert.equal(verifyDirectCart(url, 'shopify', { items: [{ variant_id: 10, quantity: 2 }] }), false);
  assert.equal(verifyDirectCart(url, 'shopify', { items: [...items, { variant_id: 30, quantity: 1 }] }), false);
});

test('Tottus cart verifies the exact public variant and quantity, not the receipt counter', () => {
  const href = 'https://www.tottus.cl/tottus-cl/articulo/110611638/arroz-basmati-1kg-tucapel/110611640';
  const variant = 'https://www.tottus.cl/tottus-cl/articulo/110611638/title/110611642';
  const hosts = ['www.tottus.cl', 'tottus.cl'];
  const wanted = [{ name: 'Arroz Basmati', productUrl: href, quantity: 2 }];
  assert.equal(officialProductKey('Tottus', href, hosts), 'tottus:110611638:110611640');
  assert.equal(officialProductKey('Tottus', 'https://www.tottus.cl/tottus-cl/basket', hosts), '');
  assert.equal(verifyCartRows('Tottus', hosts, wanted, [{ links: [href, href], quantity: 2 }]).complete, true);
  for (const rows of [[], [{ links: [href], quantity: 1 }], [{ links: [variant], quantity: 2 }], [{ links: [href], quantity: 2 }, { links: [], quantity: 1 }]]) {
    assert.equal(verifyCartRows('Tottus', hosts, wanted, rows).complete, false);
  }
});

test('reads an exact localized quantity from one explicit retailer cart row', () => {
  const make = (groups = {}, value) => Object.assign({
    getBoundingClientRect: () => ({ width: 20, height: 20 }),
    getAttribute: () => null,
    querySelectorAll: selector => groups[selector] || [],
    contains: () => false,
  }, value);
  const href = 'https://www.tottus.cl/tottus-cl/articulo/110611638/arroz-basmati-1kg-tucapel/110611640';
  const link = make({}, { href });
  const quantity = make({}, { value: '2 UN' });
  const line = make({ 'a[href]': [link], qty: [quantity] });
  const container = make({ line: [line] });
  const document = make({ region: [container] });
  const run = new Function('document', 'getComputedStyle', 'return function(){' + CART_ROWS_SCRIPT + '}')(document, () => ({ display: 'block' }));
  assert.deepEqual(run({ roots: ['region'], lines: ['line'], quantities: ['qty'] }), [{ links: [href], quantity: 2 }]);
});

test('accepts only exact available SKU quantities from a documented VTEX orderForm', () => {
  const wanted = [{ sku: '135', name: 'Leche', quantity: 2 }];
  const exact = { id: '135', quantity: 2, availability: 'available' };
  assert.equal(verifyVtexItems(wanted, { items: [exact] }).complete, true);
  assert.equal(verifyVtexItems(wanted, { items: [{ ...exact, quantity: 1 }] }).complete, false);
  assert.equal(verifyVtexItems(wanted, { items: [{ ...exact, availability: 'unavailable' }] }).complete, false);
  assert.equal(verifyVtexItems(wanted, { items: [exact, { ...exact, id: 'other' }] }).complete, false);
});

test('verifies a grocery list with different quantities without relying on a cart badge', () => {
  const wanted = [
    { sku: '135', name: 'Leche', quantity: 2 },
    { sku: '241', name: 'Arroz', quantity: 1 },
    { sku: '392', name: 'Yogur', quantity: 3 },
  ];
  const items = wanted.map(({ sku: id, quantity }) => ({ id, quantity, availability: 'available' }));
  assert.equal(verifyVtexItems(wanted, { items }).complete, true);
  const swapped = [items[0], { ...items[1], quantity: 3 }, { ...items[2], quantity: 1 }];
  assert.deepEqual(verifyVtexItems(wanted, { items: swapped }).missingItems, ['Arroz', 'Yogur']);
  assert.equal(verifyVtexItems(wanted, { items: swapped }).complete, false);
});
