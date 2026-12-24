import { FRESH_PRICE_AGE_MS } from './catalogGaps';
import { SUPERMARKET_STORES, inferredCountPackUnits, productMeasurementInBaseUnits } from './basket';
import { normalizeGtin } from './gtin';
import { foldAccents } from './text';

type Row = Record<string, unknown>;
const visible = new Set<string>(SUPERMARKET_STORES);

// Nunca comparar el precio de una caja con el de una unidad. Sin código
// verificable exigimos coincidencia de marca, nombre completo y contenido.
function identity(row: Row) {
  const name = foldAccents(String(row.name ?? '')).trim();
  const brand = foldAccents(String(row.brand ?? '')).trim();
  const gtin = normalizeGtin(row.sku, String(row.store));
  const size = productMeasurementInBaseUnits(name);
  const count = name.match(/\b(\d+)\s*(?:unidades?|un|uds?|rollos?)\b/)?.[1];
  if (!gtin && (!brand || (!size && !count))) return null;
  return JSON.stringify([gtin || [brand, name], size, count, Number(row.pack_units ?? 1), row.sales_unit || '']);
}

export function quoteQuality<T extends Row>(rows: T[], now = Date.now(), singlePackageTerm = '') {
  const rejected: {row: T; reason: 'precio' | 'fecha' | 'disponibilidad' | 'precio extremo' | 'multipack'}[] = [];
  const single = productMeasurementInBaseUnits(singlePackageTerm)
    && !/\b(?:pack|unidades?|un|uds?|rollos?)\b/i.test(singlePackageTerm)
    && inferredCountPackUnits(singlePackageTerm, singlePackageTerm) === 1;
  const groups = new Map<string, Map<string, number>>();
  const keys = new Map<T, string>();
  const valid = rows.filter(row => {
    const store = String(row.store);
    const price = Number(row.price);
    const seen = Date.parse(String(row.last_seen_at ?? ''));
    if (!visible.has(store) || row.in_stock !== true) {
      rejected.push({row, reason: 'disponibilidad'});
    } else if (!['number','string'].includes(typeof row.price) || !Number.isSafeInteger(price) || price <= 0) {
      rejected.push({row, reason: 'precio'});
    } else if (!Number.isFinite(seen) || seen < now - FRESH_PRICE_AGE_MS || seen > now + 300000) {
      rejected.push({row, reason: 'fecha'});
    } else if (single && (Number(row.pack_units) > 1 || inferredCountPackUnits(String(row.name), '') > 1)) {
      rejected.push({row, reason: 'multipack'});
    } else {
      const key = identity(row);
      if (key) {
        keys.set(row, key);
        const prices = groups.get(key) ?? new Map<string, number>();
        // No usar como referencia una tienda con precios contradictorios.
        prices.set(store, prices.has(store) && prices.get(store) !== price ? NaN : price);
        groups.set(key, prices);
      }
      return true;
    }
    return false;
  });
  const accepted = valid.filter(row => {
    const prices = groups.get(keys.get(row) ?? '');
    if (!prices || prices.size < 3) return true;
    const peers = [...prices].filter(([store, price]) => store !== row.store && Number.isFinite(price))
      .map(([, price]) => price).sort((a,b) => a-b);
    if (peers.length < 2) return true;
    const low = peers[0], high = peers[peers.length - 1];
    if (high <= low * 1.5 && (Number(row.price) * 4 <= low || Number(row.price) >= high * 4)) {
      rejected.push({row, reason: 'precio extremo'});
      return false;
    }
    return true;
  });
  return { accepted, rejected };
}
