import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';

const basket = [
  { sku: '00780292077754', quantity: 2 },
  { sku: '00780161000162', quantity: 1 },
  { sku: '00780142025014', quantity: 3 },
];

export async function getLiderLab() {
  const cutoff = new Date(Date.now() - 21 * 86400000).toISOString();
  const { data, error } = await getSupabaseAdmin()
    .from('supermarket_products')
    .select('sku, offer_id, sales_unit, name, brand')
    .eq('store', 'Lider').eq('in_stock', true).gt('price', 0)
    .gte('last_seen_at', cutoff).in('sku', basket.map(item => item.sku));
  if (error || !data) return [];

  const items = basket.flatMap(({ sku, quantity }) => {
    const row = data.find(product => product.sku === sku);
    const oid = String(row?.offer_id ?? '').trim();
    if (!row || !oid || row.sales_unit?.toUpperCase() !== 'EACH') return [];
    return [{
      name: [row.brand, row.name].filter(Boolean).join(' '),
      product: { upc: sku, oid, q: String(quantity), qu: 'EACH' },
    }];
  });
  if (items.length !== basket.length) return [];

  // Historical Líder format. Only a check in the receiving app confirms acceptance.
  return Promise.all([items, items.slice(0, 1)].map(async selection => {
    const rid = 'convive-' + randomUUID();
    const cd = selection.map(item => item.product);
    const encoded = Buffer.from(JSON.stringify({ rid, cd })).toString('base64');
    const url = 'https://super.lider.cl/cart?shoppableAdsCartValue=' + encodeURIComponent(encoded);
    const qr = await QRCode.toDataURL(url, { width: 600, margin: 4, errorCorrectionLevel: 'M' });
    return {
      rid, url, qr,
      lines: selection.map(({ name, product }) => product.q + ' × ' + name),
    };
  }));
}

export type LiderAttempts = Awaited<ReturnType<typeof getLiderLab>>;
