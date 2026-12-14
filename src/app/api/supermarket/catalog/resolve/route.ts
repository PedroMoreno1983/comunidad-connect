import { after, NextRequest, NextResponse } from 'next/server';
import { getSupabaseUserClient } from '@/lib/server/agentIdentity';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { rememberLiveProducts } from '@/lib/supermarket/catalogLiveFill';
import { searchAllRetailerProducts, type ScrapedItem } from '@/lib/supermarket/live';
import { canonicalCatalogTerm, catalogNameOrFilter, catalogProductSearchText, catalogSearchScore, matchAnchor, matchAnchors, typoFallbackAnchors } from '@/lib/supermarket/text';
import { isProductSuitableForRequest, matchesRequestedPackageSize, needsProduceQuantityReview, SUPERMARKET_STORES } from '@/lib/supermarket/basket';
import { parseGroupShoppingList, MAX_SHOPPING_LIST_CHARS } from '@/lib/supermarket/groupDomain';
import { FRESH_PRICE_AGE_MS, STALE_PRICE_AGE_MS } from '@/lib/supermarket/catalogGaps';
import type { SupermarketCatalogProduct, SupermarketListResolution } from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const COLUMNS = 'id,store,name,brand,sku,offer_id,sales_unit,price,image_url,product_url,last_seen_at';
const MAX_LIST_CANDIDATES = 5000;
const SOLID_MATCH_SCORE = 70;
const LIVE_STORES = new Set<ScrapedItem['store']>(['Jumbo', 'Santa Isabel', 'Lider', 'Unimarc', 'Tottus']);

export async function POST(req: NextRequest) {
  const client = await getSupabaseUserClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Lista inválida.' }, { status: 400 });
  const input = body as Record<string, unknown>;
  const store = input.store;
  const list = input.list;
  if (typeof store !== 'string' || !SUPERMARKET_STORES.includes(store as typeof SUPERMARKET_STORES[number])
    || typeof list !== 'string' || list.length > MAX_SHOPPING_LIST_CHARS) {
    return NextResponse.json({ error: 'Supermercado o lista inválida.' }, { status: 400 });
  }
  const requested = parseGroupShoppingList(list, true);
  if (requested.length === 0 || requested.length > 25) {
    return NextResponse.json({ error: 'Envía entre 1 y 25 productos por bloque.' }, { status: 400 });
  }
  try {
    const admin = getSupabaseAdmin();
    const resolved: SupermarketListResolution[] = await Promise.all(requested.map(async item => {
      const anchor = matchAnchor(canonicalCatalogTerm(item.term)).replace(/[%_]/g, '');
      if (anchor.length < 2) return { term: item.term, quantity: item.quantity };
      const regularAnchors = matchAnchors(canonicalCatalogTerm(item.term));
      const fetchRows = async (age: number, anchors: string[] = regularAnchors) => {
        const rows: Record<string, unknown>[] = [];
        const filters = anchors.map(catalogNameOrFilter).join(',');
        // Rank every candidate, not only the newest 350. The desired brand or
        // package can be further down the same catalog that browsing displays.
        for (let offset = 0; rows.length < MAX_LIST_CANDIDATES; offset += 500) {
          let query = admin.from('supermarket_products').select(COLUMNS)
            .eq('store', store).eq('in_stock', true).gt('price', 0)
            .gte('last_seen_at', new Date(Date.now() - age).toISOString())
            .or(filters).order('last_seen_at', { ascending: false }).order('id');
          if (store === 'Lider') query = query.not('sku', 'is', null).not('offer_id', 'is', null);
          const result = await query.range(offset, offset + 499);
          if (result.error) throw result.error;
          const batch = result.data ?? [];
          rows.push(...batch);
          if (batch.length < 500) break;
        }
        return rows;
      };
      let rows = await fetchRows(FRESH_PRICE_AGE_MS);
      let usedStale = false;
      if (!rows.length) {
        rows = await fetchRows(STALE_PRICE_AGE_MS);
        usedStale = true;
      }
      const suitable = (name: string, brand: string, sku?: string, offerId?: string) => (
        catalogSearchScore(item.term, catalogProductSearchText(name, brand)) >= 0
        && isProductSuitableForRequest(name, item.term, item.unit, { brand })
        && !needsProduceQuantityReview(name, item.term, item.quantity, item.unit)
        && matchesRequestedPackageSize(name, item.term)
        && (store !== 'Lider' || Boolean(sku && offerId))
      );
      const pickBest = (candidates: Record<string, unknown>[]) => candidates.map(row => ({ row, score: catalogSearchScore(item.term, catalogProductSearchText(String(row.name || ''), String(row.brand || ''))) }))
        .filter(entry => suitable(String(entry.row.name), String(entry.row.brand || ''), String(entry.row.sku || ''), String(entry.row.offer_id || '')))
        .sort((a, b) => b.score - a.score || Number(a.row.price) - Number(b.row.price))[0];
      let best = pickBest(rows);
      // A recent spice jar must not hide an older exact vegetable.
      if ((!best || best.score < SOLID_MATCH_SCORE) && !usedStale) {
        const older = pickBest(await fetchRows(STALE_PRICE_AGE_MS));
        if (older && (!best || older.score > best.score)) best = older;
      }
      // "mantequiya" o "detergnte" no traen filas con el ILIKE exacto: se
      // reintenta con anclas cortas y el puntaje tolerante decide.
      const fallbackAnchors = typoFallbackAnchors(canonicalCatalogTerm(item.term));
      if (!best && fallbackAnchors.length > 0) {
        best = pickBest(await fetchRows(STALE_PRICE_AGE_MS, fallbackAnchors));
      }
      if ((!best || best.score < SOLID_MATCH_SCORE) && LIVE_STORES.has(store as ScrapedItem['store'])) {
        const live = (await searchAllRetailerProducts(store as ScrapedItem['store'], item.term, { interactive: true }).catch(error => {
          console.error('[supermarket list resolution] live search failed', error);
          return [];
        }))
          .filter(hit => hit.store === store && suitable(hit.name, hit.brand || '', hit.sku, hit.offerId))
          .sort((a, b) => catalogSearchScore(item.term, catalogProductSearchText(b.name, b.brand || '')) - catalogSearchScore(item.term, catalogProductSearchText(a.name, a.brand || '')) || a.price - b.price);
        const chosen = live[0];
        const chosenScore = chosen ? catalogSearchScore(item.term, catalogProductSearchText(chosen.name, chosen.brand || '')) : -1;
        if (chosen && (!best || chosenScore > best.score)) {
          after(async () => {
            try { await rememberLiveProducts(store, item.term, live.slice(0, 8)); }
            catch (error) { console.error('[supermarket list resolution] live persistence failed', error); }
          });
          return {
            term: item.term,
            quantity: item.quantity,
            product: {
              id: chosen.sku || `${store}:${chosen.name}`,
              store,
              name: chosen.name,
              brand: chosen.brand || '',
              sku: chosen.sku,
              offerId: chosen.offerId,
              salesUnit: chosen.salesUnit,
              price: chosen.price,
              imageUrl: chosen.imageUrl,
              productUrl: chosen.productUrl,
              fetchedAt: new Date().toISOString(),
            },
          };
        }
      }
      if (!best) return { term: item.term, quantity: item.quantity };
      const row = best.row;
      const product: SupermarketCatalogProduct = {
        id: String(row.id), store, name: String(row.name), brand: String(row.brand || ''),
        sku: String(row.sku || '') || undefined, offerId: String(row.offer_id || '') || undefined,
        salesUnit: String(row.sales_unit || '') || undefined, price: Number(row.price),
        imageUrl: String(row.image_url || '') || undefined, productUrl: String(row.product_url || '') || undefined,
        fetchedAt: String(row.last_seen_at || '') || undefined,
      };
      return { term: item.term, quantity: item.quantity, product };
    }));
    return NextResponse.json({ resolved }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) {
    console.error('[supermarket list resolution] failed', failure);
    return NextResponse.json({ error: 'No se pudo consultar el catálogo.' }, { status: 502 });
  }
}
