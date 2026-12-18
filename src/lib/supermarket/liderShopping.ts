import type { SupermarketSearchCandidate } from '@/lib/types';

export function liderSearch(query: string) {
  return 'https://www.lider.cl/search?q=' + encodeURIComponent(query.trim());
}

export function liderRows(items: SupermarketSearchCandidate[]) {
  const seen = new Map<string, number>();
  return items.map(item => {
    const identity = JSON.stringify([item.sku || item.id, item.quantity]);
    const occurrence = seen.get(identity) ?? 0;
    seen.set(identity, occurrence + 1);
    return { item, key: identity + ':' + occurrence };
  });
}

export function progressKey(user: string, community: string, list: string, keys: string[]) {
  return 'convive:lider:' + JSON.stringify([user, community, list, [...keys].sort()]);
}

export function readProgress(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter(value => typeof value === 'string') : [];
  } catch {
    return [];
  }
}
