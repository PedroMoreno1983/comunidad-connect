import assert from 'node:assert/strict';
import test from 'node:test';
import { CART_ROWS_SCRIPT, increaseMeasuredQuantity, officialProductKey, verifyCartRows } from '../src/cartVerification.mjs';
import { STORE_CONFIGS } from '../src/stores.mjs';

const { cartRows, hosts } = STORE_CONFIGS.aCuenta;
const expected = [{ name: 'Arroz aCuenta', quantity: 1, productUrl: 'https://www.acuenta.cl/p/arroz-grado-2-grano-largo-bolsa-1-kg-acuenta-429960' }];
const heading = { innerText: 'Carrito de compras' };
const selector = '[data-testid^="product-context-provider-"][data-testid$="-productInCart"]';

function readFixture(lines, { title = heading.innerText, drawerVisible = true } = {}) {
  const rows = lines.map(({ id, quantity, wrapperInDrawer = true }) => {
    const wrapper = { getAttribute: () => id };
    return {
      wrapper,
      wrapperInDrawer,
      closest: s => (assert.equal(s, selector), wrapper),
      querySelectorAll: s => (assert.equal(s, '[data-testid="cart-quantifier-spinner"] input'), [{ value: quantity }]),
    };
  });
  const drawer = {
    hidden: !drawerVisible,
    contains: wrapper => rows.some(row => row.wrapper === wrapper && row.wrapperInDrawer),
    querySelectorAll: s => s === 'h1' ? [{ innerText: title }] : (assert.equal(s, '[data-testid^="product-cart-"]'), rows),
  };
  const document = { querySelectorAll: s => (assert.equal(s, '[role="dialog"]'), [drawer]) };
  const getComputedStyle = el => ({ display: el.hidden ? 'none' : 'block', visibility: 'visible' });
  const size = { getBoundingClientRect: () => ({ width: 10, height: 10 }) };
  const getSize = (el) => Object.assign(el, size);
  getSize(drawer);
  const original = drawer.querySelectorAll;
  drawer.querySelectorAll = s => original(s).map(el => {
    const result = getSize(el);
    if (s !== 'h1') {
      const query = el.querySelectorAll;
      el.querySelectorAll = inner => query(inner).map(getSize);
    }
    return result;
  });
  return new Function('document', 'getComputedStyle', 'return function(){' + CART_ROWS_SCRIPT + '}')(document, getComputedStyle)(cartRows);
}

const line = (id = '429960', quantity = '1') => ({ id: 'product-context-provider-' + id + '-productInCart', quantity });
const proof = (rows, request = expected) => verifyCartRows('aCuenta', hosts, request, rows);

test('aCuenta drawer verifies measured product ID and quantity without a link', () => {
  const rows = readFixture([line()]);
  assert.deepEqual(rows, [{ links: [], productId: '429960', quantity: 1 }]);
  assert.equal(proof(rows).complete, true);
  assert.equal(proof(readFixture([line('429960', '2')]), [{ ...expected[0], quantity: 2 }]).complete, true);
  assert.equal(officialProductKey('aCuenta', 'https://acuenta.cl/p/nuevo-nombre-429960/?x=y', hosts), 'acuenta:429960');
});

test('aCuenta drawer with mismatched or unreadable IDs or quantity does not certify', () => {
  assert.equal(proof(readFixture([line('429961')])).complete, false);
  assert.equal(proof(readFixture([line('429960', '2')])).complete, false);
  assert.equal(proof(readFixture([line('429960', '')])).complete, false);
  assert.equal(proof(readFixture([{ ...line(), id: 'product-context-provider-not-an-id-productInCart' }])).complete, false);
  assert.equal(proof(readFixture([{ ...line(), wrapperInDrawer: false }])).complete, false);
  assert.equal(proof(readFixture([line(), line('429961')])).complete, false);
  assert.equal(proof([{ links: ['https://www.acuenta.cl/p/otro-429961'], productId: '429960', quantity: 1 }]).complete, false);
  assert.equal(officialProductKey('aCuenta', 'https://example.com/p/arroz-429960', hosts), '');
});

test('aCuenta drawer ignores hidden drawers, delivery dialogs and empty carts', () => {
  assert.equal(readFixture([line()], { drawerVisible: false }), null);
  assert.equal(readFixture([line()], { title: 'Elige un método de entrega' }), null);
  assert.equal(proof(readFixture([])).complete, false);
});


test('aCuenta increments only after each exact PDP spinner transition is confirmed', async () => {
  let clicks = 0;
  const reads = [1, 1, null, 1, 2, 2, 3];
  assert.equal(await increaseMeasuredQuantity({
    target: 3,
    read: async () => reads.shift(),
    click: async () => (++clicks, true),
    wait: async () => {},
  }), true);
  assert.equal(clicks, 2);
  assert.equal(reads.length, 0);
});

test('aCuenta never retries an unconfirmed click, and never clicks with unknown, over-target or stale quantity', async () => {
  for (const [reads, expectedClicks] of [[[1, 1, 1, 1], 1], [[1, 1, 3], 1], [[null], 0], [[3], 0], [[1, null], 0]]) {
    let clicks = 0;
    assert.equal(await increaseMeasuredQuantity({
      target: 2,
      attempts: 2,
      read: async () => reads.shift(),
      click: async () => (++clicks, true),
      wait: async () => {},
    }), false);
    assert.equal(clicks, expectedClicks);
  }
  assert.equal(await increaseMeasuredQuantity({
    target: 2,
    read: async () => 2,
    click: async () => assert.fail('already exact, expected no clicks'),
  }), true);
});


test('aCuenta waits for the exact spinner after an initial cart badge change', async () => {
  let clicks = 0;
  const reads = [null, null, 1, 1, 2];
  const run = (read) => increaseMeasuredQuantity({
    target: 2,
    waitForFirst: true,
    attempts: 3,
    read,
    click: async () => (++clicks, true),
    wait: async () => {},
  });
  assert.equal(await run(async () => reads.shift()), true);
  assert.equal(clicks, 1);
  assert.equal(await run(async () => null), false);
  assert.equal(clicks, 1, 'never click again when the first quantity remains unknown');
});
