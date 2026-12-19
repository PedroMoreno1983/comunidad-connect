import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { failedProductPage, loadLiderProduct, readLiderControls } from '../src/liderProduct.mjs';
import { sanitizeSessionRequest } from '../src/stores.mjs';
import { verifyLiderCart } from '../src/cartVerification.mjs';

const sku = '00780292077754';
const item = { sku, name: 'Leche Colun 1 L', quantity: 2, productUrl: 'https://www.lider.cl/ip/leche/' + sku };

function fixture(start = 0) {
  const model = { qty: start, pages: [], clicks: [], searches: 0 };
  const io = {
    navigate: async url => model.pages.push(url),
    fallback: () => model.searches++,
    state: async () => model.pages.length === 1 ? 'error' : 'ok',
    challenge: async () => { throw new Error('stop'); },
    wait: async () => {},
    read: async (code, listing) => {
      assert.equal(code, sku);
      assert.equal(listing, true);
      return model.qty ? { plus: 'plus', quantity: model.qty } : { add: 'add' };
    },
    click: async button => { model.clicks.push(button); model.qty++; return true; },
  };
  return { model, io };
}

test('a valid URL with a store error is not a valid product page', () => {
  assert.ok(failedProductPage('Lo sentimos, no encontramos esta página'));
  assert.ok(failedProductPage('Página no encontrada'));
  assert.ok(!failedProductPage('Lider Leche entera 1 L Agregar'));
  assert.throws(() => sanitizeSessionRequest({ store: 'Lider', items: [{ ...item, sku: '00780292080185' }] }));
});

for (const qty of [0, 1, 2]) {
  test('recovers from a broken product page with ' + qty + ' already in cart', async () => {
    const { io, model } = fixture(qty);
    assert.equal(await loadLiderProduct(item, io), 'measured');
    assert.equal(model.searches, 1);
    assert.equal(new URL(model.pages[1]).searchParams.get('q'), item.name);
    assert.equal(model.qty, 2);
    assert.equal(model.clicks.length, 2 - qty);
    assert.equal(verifyLiderCart([item], [{ href: 'https://www.lider.cl/ip/lacteos/leche/' + sku, label: 'Leche, 2 en el carro' }]).complete, true);
  });
}

test('no search or click while a human challenge is pending', async () => {
  const { io, model } = fixture();
  io.state = async () => 'blocked';
  await assert.rejects(loadLiderProduct(item, io), /stop/);
  assert.equal(model.searches, 0);
  assert.equal(model.clicks.length, 0);
});

test('no repeated add after uncertain quantity and no substitution on missing matches', async () => {
  const { io, model } = fixture();
  io.state = async () => 'ok';
  io.read = async () => ({ add: 'add' });
  assert.equal(await loadLiderProduct(item, io), 'review');
  assert.deepEqual(model.clicks, ['add']);
  assert.equal(model.searches, 0);
  io.read = async () => null;
  assert.equal(await loadLiderProduct(item, io), 'missing');
  assert.equal(model.clicks.length, 1);
});

test('browser script only picks the exact result and rejects a mixed card', () => {
  const button = { getClientRects: () => [1], closest: () => card };
  const links = [];
  const card = { querySelectorAll: selector => selector.startsWith('a[') ? links : selector.includes('"atc"') ? [button] : [] };
  const main = { querySelectorAll: () => links };
  const run = () => vm.runInNewContext('(' + readLiderControls.toString() + ')(sku,true)', {
    document: { querySelector: () => main }, location: new URL('https://www.lider.cl/search?q=leche'), URL, sku,
  });
  links.push({ href: item.productUrl + '9', closest: () => card, getClientRects: () => [1] });
  assert.equal(run(), null);
  links.push({ ...links[0], href: item.productUrl });
  assert.equal(run(), null);
  links.shift();
  assert.equal(run().add, button);
});
