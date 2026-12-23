import { expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import requests from '../../scripts/audit-family-500.json';
import { parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import { buildBasketComparison, buildSupermarketCandidate, isProductSuitableForRequest, SUPERMARKET_STORES } from '@/lib/supermarket/basket';
import { catalogReferences, withCatalogFacts } from '@/lib/supermarket/catalogFacts';
import { foldAccents, matchAnchors, productMatchScore } from '@/lib/supermarket/text';
import { compareProduct, referenceOnly } from '@/lib/supermarket/productComparison';
import { paperQuote } from '@/lib/supermarket/paper';

it('mantiene 500 solicitudes distintas', () => {
  expect(requests).toHaveLength(500);
  expect(new Set(requests).size).toBe(500);
});

// Exportación de solo lectura en bloques de 12.000 filas. Nunca consulta cuentas
// ni carga carros. No simula las búsquedas en vivo ni las promociones por volumen.
const folder = process.env.SUPERMARKET_AUDIT_DIR;
it.skipIf(!folder)('audita 500 solicitudes en seis tiendas con el catálogo exportado', () => {
  const dir = folder!;
  const rows = Array.from({ length: Number(process.env.AUDIT_BLOCKS || 6) }, (_, i) =>
    readFileSync(join(dir, 'super500-' + i * 12000 + '.jsonl'), 'utf8').trim().split(/\r?\n/).map(line => {
      const [store, name, price, brand, sku, offer_id, pack_units, minimum_packs, last_seen_at]: string[] = JSON.parse(line);
      const row = withCatalogFacts({store, name, price: Number(price), brand, sku, offer_id, pack_units,
        minimum_packs, last_seen_at: last_seen_at.replace(/^(\d\d)-(\d\d)-(\d\d) /, '20$3-$2-$1T') + ':00-03:00', in_stock: true});
      return { row, text: foldAccents(String(row.name)) };
    })).flat();
  const report = requests.flatMap((request, index) => {
    const parsed = parseGroupShoppingList(request, true);
    expect(parsed, request).toHaveLength(1);
    const [{ term, quantity, unit }] = parsed;
    const anchors = matchAnchors(term).map(foldAccents);
    const pool = rows.filter(r => anchors.some(a => r.text.includes(a))).map(r => r.row);
    const hits = pool.filter(r => isProductSuitableForRequest(String(r.name), term, unit, { brand: String(r.brand) }))
      .map(r => ({ ...r, match_relevance: productMatchScore(term, String(r.name)) }))
      .sort((a,b) => b.match_relevance - a.match_relevance);
    const baskets = buildBasketComparison([term], { [term]: hits }, { [term]: quantity }, { [term]: unit });
    const alternatives = hits.map(r => buildSupermarketCandidate(r, term, quantity, unit));
    const { offers } = compareProduct(term, baskets.comparisons, alternatives);
    const refs = catalogReferences(term, pool, quantity);
    return SUPERMARKET_STORES.map(store => {
      const offer = offers.find(i => i.store === store);
      const ref = refs.find(i => i.store === store);
      if (offer) {
        expect(offer.lineTotal).toBe(offer.price * offer.quantity);
        expect(offer.price).toBeGreaterThan(0);
      }
      const paper = offer && paperQuote(offer);
      return { id: index + 1, request, term, store,
        status: offer ? referenceOnly(offer) ? 'Sin carro directo' : paper && (!paper.layers || !paper.rate) ? 'Papel incompleto' : 'Candidato'
          : ref ? ref.byWeight ? 'Granel' : 'Alternativa' : 'Sin coincidencia',
        name: offer?.name ?? ref?.name, price: offer?.price ?? ref?.price, count: offer?.quantity ?? ref?.count,
        total: offer?.lineTotal ?? ref?.amount, date: offer?.fetchedAt ?? ref?.fetchedAt,
        note: paper?.note ?? ref?.reason };
    });
  });
  expect(report).toHaveLength(3000);
  writeFileSync(join(dir, 'audit500.json'), JSON.stringify(report));
}, 180000);
