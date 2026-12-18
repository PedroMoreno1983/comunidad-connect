import type { SupermarketBasketCandidate, SupermarketSearchCandidate } from '@/lib/types';
import { needsProduceQuantityReview } from './basket';

export function referenceOnly(item: SupermarketSearchCandidate) {
  return item.store === 'Lider' && (!item.sku || !item.offerId);
}

const date = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short' });
export function observedDate(item: SupermarketSearchCandidate) {
  const seen = Date.parse(item.fetchedAt || '');
  return Number.isFinite(seen) ? date.format(seen) : 'sin fecha';
}

export function compareProduct(term: string, baskets: SupermarketBasketCandidate[], alternatives: SupermarketSearchCandidate[] = []) {
  const offers: SupermarketSearchCandidate[] = [];
  const missing: string[] = [];
  for (const basket of baskets) {
    const item = basket.items.find(i => i.requestedTerm === term)
      ?? alternatives.find(i => i.store === basket.store && i.requestedTerm === term && referenceOnly(i)
        && !needsProduceQuantityReview(i.name, term, i.requestedQuantity, i.requestedUnit));
    if (item && item.lineTotal > 0) offers.push({ ...item, store: basket.store });
    else missing.push(basket.store);
  }
  return { offers: offers.sort((a, b) => a.lineTotal - b.lineTotal), missing };
}
