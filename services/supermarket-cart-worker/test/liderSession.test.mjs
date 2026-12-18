import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMetrics, reusable, requestCheck, RepeatedCheck, stopAtCheck } from '../src/liderSession.mjs';
import { sanitizeSessionRequest, sessionFingerprint } from '../src/stores.mjs';
import { verifyLiderCart, increaseMeasuredQuantity } from '../src/cartVerification.mjs';

const item = { id: 'milk', name: 'Leche', quantity: 2, productUrl: 'https://www.lider.cl/ip/leche/00123' };
const payload = items => sanitizeSessionRequest({ store: 'Lider', items });
const fingerprint = items => sessionFingerprint('u', payload(items));

test('only a live matching account, community and basket resumes beyond one minute', () => {
  const session = { store: 'Lider', userId: 'u', community: 'c', fingerprint: fingerprint([item]),
    createdAt: 0, expiresAt: 90000, hardExpiresAt: 100000, status: 'needs_user' };
  const match = (row, user = 'u', community = 'c') => reusable(row, user, fingerprint([item]), community, 70000);
  assert.ok(match(session));
  assert.ok(!match(session, 'other'));
  assert.ok(!match(session, 'u', 'other'));
  for (const override of [{ closed: true }, { status: 'failed' }, { expiresAt: 70000 }, { hardExpiresAt: 70000 },
    { store: 'Tottus' }, { fingerprint: fingerprint([{ ...item, quantity: 3 }]) }]) {
    assert.ok(!match({ ...session, ...override }));
  }
});

test('duplicate product links are merged and excess is not counted as success', () => {
  const { items } = payload([item, { ...item, productUrl: 'https://super.lider.cl/ip/milk/123' }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 4);
  const proof = verifyLiderCart(items, [{ href: item.productUrl, label: 'Leche, 5 en el carro' }]);
  assert.equal(proof.excess, 1);
  assert.equal(proof.complete, false);
  assert.throws(() => payload([item, { ...item, quantity: 99 }]));
});

test('resume adds only measured shortage and does not repeat at target', async () => {
  let qty = 2;
  const run = () => increaseMeasuredQuantity({ target: 3, read: async () => qty,
    click: async () => { qty++; return true; }, wait: async () => {} });
  assert.ok(await run());
  assert.ok(await run());
  assert.equal(qty, 3);
});

for (const persistent of [true, false]) {
  test('one prompt even if challenge persists or returns: ' + persistent, async () => {
    const session = { metrics: newMetrics(), items: [item], missingItems: [] };
    let prompts = 0;
    const hooks = { assertOpen() {}, waitForUser: async () => { prompts++; }, update: patch => Object.assign(session, patch) };
    const check = () => requestCheck(session, hooks, async () => persistent, 'Verificar');
    if (!persistent) await check();
    await assert.rejects(check, RepeatedCheck);
    stopAtCheck(session, hooks);
    assert.equal(session.status, 'partial');
    assert.deepEqual(session.missingItems, ['Leche']);
    assert.equal(prompts, 1);
    assert.equal(session.metrics.challenges, 1);
    assert.equal(session.metrics.stopped, 1);
  });
}
