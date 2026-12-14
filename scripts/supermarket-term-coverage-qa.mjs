// QA de solo lectura: ¿cuántos términos de lista encuentra cada tienda?
//
// Lee tests/fixtures/supermarket-term-corpus.json (términos como los escribe la
// gente: genéricos, plurales, marcas, coloquiales y con error de tipeo), busca
// cada uno en supermarket_products con el mismo filtro y puntaje que usa la
// lista del súper (/api/supermarket/catalog/resolve) y reporta, por tienda, qué
// términos quedan sin producto. Para cada faltante muestra fichas que contienen
// alguna palabra del término, para distinguir "el catálogo no lo tiene" de
// "lo tiene con otro nombre".
//
// No escribe en la base, no consulta tiendas en vivo y no llama a ningún LLM.
//
// Uso:  node scripts/supermarket-term-coverage-qa.mjs [--store Jumbo] [--kind marca] [--json salida.json]
// Lee NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY de .env.local.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { loadEnvFile } = require('./load-env');
loadEnvFile(path.join(root, '.env.local'));

const jiti = createJiti(import.meta.url, {
  alias: {
    '@': path.join(root, 'src'),
    'server-only': path.join(root, 'tests/stubs/server-only.ts'),
  },
});
const text = await jiti.import(path.join(root, 'src/lib/supermarket/text.ts'));
const basket = await jiti.import(path.join(root, 'src/lib/supermarket/basket.ts'));
const domain = await jiti.import(path.join(root, 'src/lib/supermarket/groupDomain.ts'));

const args = process.argv.slice(2);
const option = name => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const onlyStore = option('store');
const onlyKind = option('kind');
const jsonOut = option('json');
const STALE_DAYS = Number(option('days') || 30);
const SOLID = 70;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY (.env.local).');
  process.exit(1);
}
const { createClient } = require('@supabase/supabase-js');
const db = createClient(url, key, { auth: { persistSession: false } });

const corpus = JSON.parse(readFileSync(path.join(root, 'tests/fixtures/supermarket-term-corpus.json'), 'utf8'))
  .terms.filter(entry => !onlyKind || entry.kind === onlyKind);
const stores = basket.SUPERMARKET_STORES.filter(store => !onlyStore || store === onlyStore);
const cutoff = new Date(Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000).toISOString();
const COLUMNS = 'id,store,name,brand,sku,offer_id,price,last_seen_at';

async function rowsFor(store, anchors, limit = 3000) {
  const filters = anchors.map(text.catalogNameOrFilter).join(',');
  const rows = [];
  for (let offset = 0; rows.length < limit; offset += 1000) {
    let query = db.from('supermarket_products').select(COLUMNS)
      .eq('store', store).eq('in_stock', true).gt('price', 0).gte('last_seen_at', cutoff)
      .or(filters).order('id').range(offset, offset + 999);
    if (store === 'Lider') query = query.not('sku', 'is', null).not('offer_id', 'is', null);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}

function best(rows, item, store) {
  return rows
    .map(row => ({ row, score: text.catalogSearchScore(item.term, text.catalogProductSearchText(row.name, row.brand || '')) }))
    .filter(({ row, score }) => score >= 0
      && basket.isProductSuitableForRequest(row.name, item.term, item.unit, { brand: row.brand || '' })
      && (store !== 'Lider' || (row.sku && row.offer_id)))
    .sort((a, b) => b.score - a.score || a.row.price - b.row.price)[0];
}

const results = [];
for (const entry of corpus) {
  const [item] = domain.parseGroupShoppingList(entry.term, true);
  if (!item) { results.push({ ...entry, store: '*', status: 'no-parse' }); continue; }
  const canonical = text.canonicalCatalogTerm(item.term);
  for (const store of stores) {
    let rows = await rowsFor(store, text.matchAnchors(canonical));
    let hit = best(rows, item, store);
    let via = 'ancla';
    if (!hit) {
      const fallback = text.typoFallbackAnchors(canonical);
      if (fallback.length) {
        rows = await rowsFor(store, fallback);
        hit = best(rows, item, store);
        via = 'ancla corta';
      }
    }
    const status = !hit ? 'falta' : hit.score < SOLID ? 'debil' : 'ok';
    let nearby = [];
    if (status !== 'ok') {
      const words = text.significantWords(item.term);
      const loose = await rowsFor(store, words.length ? words : [canonical], 200);
      nearby = loose.slice(0, 5).map(row => `${row.name}${row.brand ? ` [${row.brand}]` : ''}`);
    }
    results.push({
      ...entry, store, status, via: hit ? via : undefined,
      product: hit ? `${hit.row.name}${hit.row.brand ? ` [${hit.row.brand}]` : ''}` : undefined,
      score: hit?.score, nearby,
    });
  }
}

const byStore = new Map();
for (const result of results) {
  const bucket = byStore.get(result.store) ?? { ok: 0, debil: 0, falta: 0 };
  bucket[result.status] = (bucket[result.status] ?? 0) + 1;
  byStore.set(result.store, bucket);
}
console.log(`\nCobertura de ${corpus.length} términos (precios de los últimos ${STALE_DAYS} días)\n`);
for (const [store, bucket] of byStore) {
  console.log(`${store.padEnd(13)} ok ${String(bucket.ok).padStart(3)}  débil ${String(bucket.debil).padStart(3)}  falta ${String(bucket.falta).padStart(3)}`);
}
for (const result of results.filter(r => r.status !== 'ok')) {
  console.log(`\n[${result.store}] ${result.status.toUpperCase()} "${result.term}" (${result.kind})${result.product ? ` → ${result.product} (${result.score})` : ''}`);
  for (const name of result.nearby) console.log(`    cerca: ${name}`);
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 2));
