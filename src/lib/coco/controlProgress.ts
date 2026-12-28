import type { ControlOffer, ControlBoard } from '@/lib/types';
const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
export const days = (a: string, b: string) =>
  (Date.parse(a) - Date.parse(b)) / 86400000;
export function comparable(offers: ControlOffer[], id: string, today: string) {
  const latest = new Map<string, ControlOffer>();
  for (const o of offers) if (o.item === id) latest.set(key(o.provider), o);
  return [...latest.values()]
    .filter((o) => o.expires >= today)
    .sort((a, b) => a.price + a.installation - b.price - b.installation);
}
export function monitor(b: ControlBoard) {
  let overdue = 0,
    dueSoon = 0,
    ready = 0,
    expired = 0,
    issues = 0;
  for (const i of b.report.items) {
    const e = b.history.find((h) => h.item === i.id);
    if (e && e.state !== 'active') continue;
    if (i.kind === 'finance') issues++;
    if (!e) continue;
    if (e.deadline) {
      const left = days(e.deadline, b.today);
      if (left < 0) overdue++;
      else if (left <= 7) dueSoon++;
    }
    const count = b.report.extra?.insights[i.id]?.count;
    if (count) {
      const offers = b.offers || [];
      if (comparable(offers, i.id, b.today).length >= count) ready++;
      expired += offers.filter(
        (x) => x.item === i.id && x.expires < b.today,
      ).length;
    }
  }
  return { overdue, dueSoon, ready, expired, issues };
}
