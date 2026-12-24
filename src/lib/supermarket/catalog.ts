import 'server-only';
import { quoteQuality } from './quoteQuality';
import { catalogReferences, referenceSkus, withCatalogFacts } from './catalogFacts';

import {
  buildBasketComparison,
  buildSupermarketCandidate,
  isProductSuitableForRequest,
  normalizeRequestedQuantity,
  SUPERMARKET_STORES,
} from '@/lib/supermarket/basket';
import { fetchBatchSupermarketRows } from '@/lib/supermarket/catalogBatch';
import {
  FRESH_PRICE_AGE_MS,
  LIVE_GAP_STORES,
  liveGapSearchPairs,
  mergeMissingStoreRows,
  storesWithHits,
  termsMissingAnyStore,
} from '@/lib/supermarket/catalogGaps';
import { attachSameProductRows } from '@/lib/supermarket/gtinMatch';
import { searchAllRetailerProducts } from '@/lib/supermarket/live';
import { foldedAccentVariants, matchAnchor, matchAnchors, productMatchScore } from '@/lib/supermarket/text';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { SupermarketMeasurementUnit, SupermarketStorePolicy } from '@/lib/types';

const GLOBAL_CANDIDATE_LIMIT = 200;
const STORE_FALLBACK_LIMIT = 250;
const PACK_CANDIDATE_LIMIT = 300;
const PRODUCT_COLUMNS = 'id,sku,offer_id,sales_unit,store,name,brand,product_url,image_url,price,list_price,in_stock,last_seen_at,channel_type,pack_units,minimum_packs';
/**
 * Promoción por volumen (issue #96). Va aparte de PRODUCT_COLUMNS a propósito:
 * si la migración 20261013140000 todavía no está aplicada, pedir estas columnas
 * en la consulta principal la haría fallar entera. Así solo se pierde la promo
 * y el total queda marcado como estimado.
 */
const PROMO_COLUMNS = 'id,promo_min_qty,promo_total_price,promo_label,promo_group,promo_checked_at';
const PROMO_FIELDS = ['promo_min_qty', 'promo_total_price', 'promo_label', 'promo_group', 'promo_checked_at'] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function normalizeRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(asRecord).filter((row): row is Record<string, unknown> => row !== null)
    : [];
}

function deduplicateRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  return rows.filter(row => {
    const key = String(row.id || `${row.store}:${row.product_url}:${row.name}:${row.price}`);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function scoreRows(
  rows: Record<string, unknown>[],
  term: string,
  requestedUnit: SupermarketMeasurementUnit | undefined,
): Record<string, unknown>[] {
  const scored = rows
    .map(withCatalogFacts)
    .map((row): Record<string, unknown> & { match_relevance: number } => ({
      ...row,
      match_relevance: productMatchScore(term, String(row.name || '')),
    }))
    .filter(row => (
      row.match_relevance >= 0
      && isProductSuitableForRequest(String(row.name || ''), term, requestedUnit, { brand: String(row.brand || '') })
    ));
  const bestRelevanceByStore = new Map<string, number>();
  for (const row of scored) {
    const store = String(row.store || '');
    bestRelevanceByStore.set(
      store,
      Math.max(bestRelevanceByStore.get(store) ?? -1, row.match_relevance),
    );
  }
  return scored
    .filter(row => row.match_relevance >= (bestRelevanceByStore.get(String(row.store || '')) ?? 0) - 15)
    .sort((left, right) => (
      right.match_relevance - left.match_relevance
      || Number(left.price || 0) - Number(right.price || 0)
    ));
}

async function ilikeTermRows(
  term: string,
  cutoff: string,
  requestedUnit: SupermarketMeasurementUnit | undefined,
  missingStores?: readonly string[],
): Promise<Record<string, unknown>[]> {
  const supabaseAdmin = getSupabaseAdmin();
  const anchors = matchAnchors(term);
  const primary = matchAnchor(term);
  const pattern = primary.length <= 2 ? `${primary}%` : `%${primary}%`;
  const { data, error } = await supabaseAdmin
    .from('supermarket_products')
    .select(PRODUCT_COLUMNS)
    .eq('in_stock', true)
    .gte('last_seen_at', cutoff)
    .ilike('name', pattern)
    .order('price', { ascending: true })
    .limit(GLOBAL_CANDIDATE_LIMIT);

  if (error) throw error;
  const initialRows = normalizeRows(data);
  const presentStores = storesWithHits(
    initialRows.filter(row => isProductSuitableForRequest(String(row.name || ''), term, requestedUnit, { brand: String(row.brand || '') })),
  );
  const storesToScan = (missingStores ?? SUPERMARKET_STORES).filter(store => !presentStores.has(store));
  const fallbackRows = (await Promise.all(storesToScan.map(async store => {
    const likePattern = (value: string) => (value.length <= 2 ? `${value}%` : `%${value}%`);
    const patterns = [...new Set([
      pattern,
      ...anchors.map(likePattern),
      ...foldedAccentVariants(primary).map(likePattern),
    ])];
    const pages = await Promise.all(patterns.map(async storePattern => {
      const { data: storeData, error: storeError } = await supabaseAdmin
        .from('supermarket_products')
        .select(PRODUCT_COLUMNS)
        .eq('in_stock', true)
        .eq('store', store)
        .gte('last_seen_at', cutoff)
        .ilike('name', storePattern)
        .order('price', { ascending: true })
        .limit(STORE_FALLBACK_LIMIT);
      if (storeError) throw storeError;
      return normalizeRows(storeData);
    }));
    return pages.flat();
  }))).flat();
  return scoreRows(deduplicateRows([...initialRows, ...fallbackRows]), term, requestedUnit);
}

function liveItemToRow(item: {
  store: string;
  name: string;
  brand: string;
  price: number;
  productUrl?: string;
  imageUrl?: string;
  sku?: string;
  offerId?: string;
  salesUnit?: string;
  originalPrice?: number;
  query: string;
}): Record<string, unknown> {
  return {
    id: item.sku || `${item.store}:${item.productUrl || item.name}`,
    store: item.store,
    name: item.name,
    brand: item.brand || null,
    product_url: item.productUrl,
    image_url: item.imageUrl,
    price: item.price,
    list_price: item.originalPrice && item.originalPrice > item.price ? item.originalPrice : null,
    in_stock: true,
    last_seen_at: new Date().toISOString(),
    channel_type: 'retail',
    pack_units: 1,
    minimum_packs: 1,
    sku: item.sku,
    offer_id: item.offerId,
    sales_unit: item.salesUnit,
    requested_term: item.query,
  };
}

async function fillLiveGaps(
  rowsByTerm: Record<string, Record<string, unknown>[]>,
  terms: string[],
  requestedUnits: Record<string, SupermarketMeasurementUnit | undefined>,
  referenceRows: Record<string, unknown>[],
): Promise<Record<string, Record<string, unknown>[]>> {
  const pairs = liveGapSearchPairs(rowsByTerm, terms, LIVE_GAP_STORES, 12);
  if (pairs.length === 0) return rowsByTerm;
  const hits = await Promise.all(pairs.map(async ({ store, term }) => {
    if (!LIVE_GAP_STORES.includes(store as typeof LIVE_GAP_STORES[number])) {
      return { term, rows: [] as Record<string, unknown>[] };
    }
    const items = await searchAllRetailerProducts(
      store as typeof LIVE_GAP_STORES[number],
      term,
      { pages: store === 'Jumbo' ? 2 : 1 },
    ).catch(() => []);
    const candidates = items.filter(item => item.store === store).map(item => liveItemToRow({ ...item, query: term }));
    if (referenceSkus([term]).length) referenceRows.push(...candidates);
    return { term, rows: scoreRows(candidates, term, requestedUnits[term]) };
  }));
  const extras: Record<string, Record<string, unknown>[]> = {};
  for (const hit of hits) {
    extras[hit.term] = [...(extras[hit.term] || []), ...hit.rows];
  }
  return mergeMissingStoreRows(rowsByTerm, extras);
}

/**
 * Completa la promoción por volumen de las filas que llegaron por las rutas de
 * respaldo (ilike, packs), que no la traen. Las del lote ya vienen con ella.
 */
async function attachVolumePromos(
  rowsByTerm: Record<string, Record<string, unknown>[]>,
): Promise<Record<string, Record<string, unknown>[]>> {
  const missingIds = [...new Set(Object.values(rowsByTerm).flat()
    .filter(row => !('promo_checked_at' in row))
    .map(row => String(row.id || ''))
    .filter(id => UUID_PATTERN.test(id)))];
  if (missingIds.length === 0) return rowsByTerm;

  const supabaseAdmin = getSupabaseAdmin();
  const promoById = new Map<string, Record<string, unknown>>();
  for (let index = 0; index < missingIds.length; index += 200) {
    const { data, error } = await supabaseAdmin
      .from('supermarket_products')
      .select(PROMO_COLUMNS)
      .in('id', missingIds.slice(index, index + 200));
    // Sin la migración aplicada no hay columnas: se sigue sin promociones.
    if (error) return rowsByTerm;
    for (const row of normalizeRows(data)) promoById.set(String(row.id), row);
  }

  return Object.fromEntries(Object.entries(rowsByTerm).map(([term, rows]) => [
    term,
    rows.map(row => {
      const promo = promoById.get(String(row.id || ''));
      if (!promo || 'promo_checked_at' in row) return row;
      return { ...row, ...Object.fromEntries(PROMO_FIELDS.map(field => [field, promo[field] ?? null])) };
    }),
  ]));
}

/**
 * Reglas por tienda: pedido mínimo y despacho. Sin la tabla (migración
 * pendiente) devuelve vacío; con `*` sigue funcionando antes de que existan
 * las columnas de despacho (migración 20261207030000).
 */
export async function fetchSupermarketStorePolicies(): Promise<SupermarketStorePolicy[]> {
  const { data, error } = await getSupabaseAdmin()
    .from('supermarket_store_policies')
    .select('*');
  if (error) return [];
  const amount = (value: unknown, allowZero: boolean): number | undefined => {
    if (value === null || value === undefined || value === '') return undefined;
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && (allowZero ? parsed >= 0 : parsed > 0) ? parsed : undefined;
  };
  return normalizeRows(data).flatMap(row => {
    const store = typeof row.store === 'string' ? row.store : '';
    if (!store) return [];
    return [{
      store,
      minimumOrder: amount(row.minimum_order, false),
      deliveryFee: amount(row.delivery_fee, true),
      freeDeliveryFrom: amount(row.free_delivery_from, false),
    }];
  });
}

export async function comparePersistedSupermarkets(
  terms: string[],
  requestedQuantities: Record<string, number> = {},
  requestedUnits: Record<string, SupermarketMeasurementUnit | undefined> = {},
  { freshOnly = false }: { freshOnly?: boolean } = {},
) {
  const freshCutoff = new Date(Date.now() - FRESH_PRICE_AGE_MS).toISOString();
  const supabaseAdmin = getSupabaseAdmin();
  const freshBatch = await fetchBatchSupermarketRows(terms, freshCutoff, requestedUnits);
  let rowsByTerm: Record<string, Record<string, unknown>[]> = freshBatch
    ?? Object.fromEntries(await Promise.all(terms.map(async term => [
      term,
      await ilikeTermRows(term, freshCutoff, requestedUnits[term]),
    ] as const)));

  // La cotización rápida no consulta tiendas externas ni actualiza el catálogo.
  // Usa solo la ventana reciente de la base y deja lo incompleto al comparador.
  const gapTerms = freshOnly ? [] : termsMissingAnyStore(rowsByTerm, terms);
  if (gapTerms.length > 0) {
    // El respaldo por nombre tampoco debe volver a cotizar precios vencidos.
    for (let offset = 0; offset < gapTerms.length; offset += 5) {
      const ilikeFills = Object.fromEntries(await Promise.all(gapTerms.slice(offset, offset + 5).map(async term => {
        const missingStores = SUPERMARKET_STORES.filter(
          store => !storesWithHits(rowsByTerm[term] || []).has(store),
        );
        return [term, await ilikeTermRows(term, freshCutoff, requestedUnits[term], missingStores)] as const;
      })));
      rowsByTerm = mergeMissingStoreRows(rowsByTerm, ilikeFills);
    }
  }

  // Mismo GTIN en otras cadenas antes de salir a buscar en vivo: el nombre de
  // Lider o aCuenta no calza con el de Santa Isabel, pero el código sí.
  rowsByTerm = await attachSameProductRows(rowsByTerm, terms, freshCutoff, PRODUCT_COLUMNS);
  const liveReferences: Record<string, unknown>[] = [];
  if (!freshOnly && termsMissingAnyStore(rowsByTerm, terms).length > 0) {
    rowsByTerm = await fillLiveGaps(rowsByTerm, terms, requestedUnits, liveReferences);
  }

  const supplementalPackEntries = await Promise.all(terms
    .filter(term => !requestedUnits[term] && (requestedQuantities[term] || 1) >= 4)
    .map(async term => {
      const anchor = matchAnchor(term);
      const pattern = anchor.length <= 2 ? `${anchor}%` : `%${anchor}%`;
      const { data, error } = await supabaseAdmin
        .from('supermarket_products')
        .select(PRODUCT_COLUMNS)
        .eq('in_stock', true)
        .gte('last_seen_at', freshCutoff)
        .ilike('name', pattern)
        .ilike('name', '%pack%')
        .order('price', { ascending: true })
        .limit(PACK_CANDIDATE_LIMIT);

      if (error) throw error;
      return [term, scoreRows(normalizeRows(data), term, undefined)] as const;
    }));
  const supplementalPackRows = Object.fromEntries(supplementalPackEntries);
  const enrichedEntries = terms.map(term => [
    term,
    quoteQuality(
      deduplicateRows([...(rowsByTerm[term] || []), ...(supplementalPackRows[term] || [])]),
      Date.now(), !requestedUnits[term] && (requestedQuantities[term] || 1) === 1 ? term : '',
    ).accepted,
  ] as [string, Record<string, unknown>[]]);

  const [pricedRows, storePolicies] = await Promise.all([
    attachVolumePromos(Object.fromEntries(enrichedEntries)),
    fetchSupermarketStorePolicies(),
  ]);
  rowsByTerm = pricedRows;
  const pricedEntries = terms.map(term => [term, rowsByTerm[term] || []] as [string, Record<string, unknown>[]]);
  const comparison = buildBasketComparison(terms, rowsByTerm, requestedQuantities, requestedUnits, storePolicies);
  const alternativesByTerm = Object.fromEntries(pricedEntries.map(([term, rows]) => {
    const requestedQuantity = normalizeRequestedQuantity(
      requestedQuantities[term] || 1,
      requestedUnits[term],
    );
    const seen = new Set<string>();
    const alternatives = rows
      .filter(row => isProductSuitableForRequest(
        String(row.name || ''),
        term,
        requestedUnits[term],
        { brand: String(row.brand || '') },
      ))
      .map(row => buildSupermarketCandidate(row, term, requestedQuantity, requestedUnits[term]))
      .filter(candidate => {
        const key = `${candidate.store}:${candidate.name}:${candidate.lineTotal}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((left, right) => (
        right.matchRelevance - left.matchRelevance
        || left.lineTotal - right.lineTotal
        || left.store.localeCompare(right.store)
      ))
      .filter(candidate => SUPERMARKET_STORES.includes(candidate.store as typeof SUPERMARKET_STORES[number]));
    const perStore = new Map<string, number>();
    const visibleAlternatives = alternatives.filter(candidate => {
      const count = perStore.get(candidate.store) ?? 0;
      if (count >= 6) return false;
      perStore.set(candidate.store, count + 1);
      return true;
    });
    return [term, visibleAlternatives] as const;
  }));

  const skus = freshOnly ? [] : referenceSkus(terms);
  const referencesByTerm: Record<string, ReturnType<typeof catalogReferences>> = {};
  if (skus.length) {
    const { data } = await supabaseAdmin.from('supermarket_products')
      .select('store,sku,name,price,in_stock,last_seen_at').in('sku', skus)
      .eq('in_stock', true).gte('last_seen_at', freshCutoff);
    const refs = quoteQuality([...liveReferences, ...normalizeRows(data)]).accepted;
    for (const term of terms) {
      referencesByTerm[term] = catalogReferences(term, refs, requestedQuantities[term] || 1);
    }
  }
  return { ...comparison, alternativesByTerm, referencesByTerm };
}

export async function searchPersistedSupermarkets(terms: string[]) {
  const comparison = await comparePersistedSupermarkets(terms);
  return (comparison.recommended ?? comparison.bestAvailable)?.items ?? [];
}
