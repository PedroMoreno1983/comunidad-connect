import type { SupermarketBasketCandidate, SupermarketSearchCandidate } from '@/lib/types';
import { needsProduceQuantityReview, presentationGroup } from './basket';
import { paperQuote } from './paper';

export function referenceOnly(item: SupermarketSearchCandidate) {
  return item.store === 'Lider' && (!item.sku || !item.offerId);
}

const date = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short' });
export function observedDate(item: Pick<SupermarketSearchCandidate, 'fetchedAt'>) {
  const seen = Date.parse(item.fetchedAt || '');
  return Number.isFinite(seen) ? date.format(seen) : 'sin fecha';
}

export function compareProduct(term: string, baskets: SupermarketBasketCandidate[], alternatives: SupermarketSearchCandidate[] = []) {
  const offers: SupermarketSearchCandidate[] = [];
  const missing: string[] = [];
  const selected = baskets.flatMap(basket => basket.items).find(i => i.requestedTerm === term);
  for (const basket of baskets) {
    const item = basket.items.find(i => i.requestedTerm === term)
      ?? alternatives.find(i => i.store === basket.store && i.requestedTerm === term && referenceOnly(i)
        && (!selected || presentationGroup(term, selected.name) === presentationGroup(term, i.name))
        && !needsProduceQuantityReview(i.name, term, i.requestedQuantity, i.requestedUnit));
    if (item && item.lineTotal > 0) offers.push({ ...item, store: basket.store });
    else missing.push(basket.store);
  }
  return { offers: offers.sort((a, b) => {
    const left = paperQuote(a);
    const right = paperQuote(b);
    if (left && right) {
      const group = (left.layers ?? 99) - (right.layers ?? 99);
      if (group) return group;
      if (!left.layers) return (a.store || '').localeCompare(b.store || '');
      return (left.rate ?? Infinity) - (right.rate ?? Infinity) || a.lineTotal - b.lineTotal;
    }
    return a.lineTotal - b.lineTotal;
  }), missing };
}
