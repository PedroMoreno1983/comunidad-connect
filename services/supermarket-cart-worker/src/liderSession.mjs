import { officialProductKey } from './cartVerification.mjs';

export function reusable(session, userId, fingerprint, community, now = Date.now()) {
  if (session.closed || session.status === 'failed' || session.userId !== userId ||
      session.fingerprint !== fingerprint || now >= session.expiresAt || now >= session.hardExpiresAt) return false;
  return session.store === 'Lider' ? session.community === community : now - session.createdAt < 60_000;
}

export function groupLiderItems(items, hosts) {
  const grouped = new Map();
  for (const item of items) {
    const key = officialProductKey('Lider', item.productUrl, hosts);
    if (!key) throw new Error('Invalid product');
    const row = grouped.get(key);
    if (row) row.quantity += item.quantity;
    else grouped.set(key, { ...item });
  }
  return [...grouped.values()];
}

export function newMetrics() {
  return { sessions: 0, resumed: 0, challenges: 0, stopped: 0, completed: 0,
    checked: 0, verified: 0, excess: 0, failed: 0, searches: 0, unresolved: 0 };
}

// One human check across all product pages and the final cart.
export async function requestCheck(session, hooks, stillBlocked, detail) {
  if (!session.challenge) {
    session.challenge = true;
    session.metrics.challenges++;
    await hooks.waitForUser(detail);
    hooks.assertOpen();
    if (!await stillBlocked()) return;
  }
  session.metrics.stopped++;
  session.stopped = true;
  throw new RepeatedCheck();
}

export class RepeatedCheck extends Error {}

export function stopAtCheck(session, hooks) {
  // No final cart evidence when stopped. Never present attempted clicks as confirmed.
  const pending = session.items;
  hooks.update({
    status: 'partial',
    detail: 'Líder volvió a pedir verificación. Detuvimos la carga. Revisa el carro y usa la lista de Convive para completar lo pendiente.',
    missingItems: [...new Set([...session.missingItems, ...pending.map(item => item.name)])],
    itemName: '',
  });
}
