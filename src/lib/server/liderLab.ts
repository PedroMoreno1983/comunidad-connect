import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { productUrlForStore } from '@/lib/supermarket/productUrl';

const basket = [
  { sku: '00780292077754', quantity: 2 },
  { sku: '00780161000162', quantity: 1 },
  { sku: '00780142025014', quantity: 3 },
];

export async function getLiderLab() {
  const cutoff = new Date(Date.now() - 21 * 86400000).toISOString();
  const { data } = await getSupabaseAdmin()
    .from('supermarket_products')
    .select('sku, offer_id, sales_unit, name, brand, product_url')
    .eq('store', 'Lider').eq('in_stock', true).gt('price', 0)
    .gte('last_seen_at', cutoff).in('sku', basket.map(item => item.sku));

  const milk = data?.find(row => row.sku === basket[0].sku);
  const productUrl = productUrlForStore('Lider', milk?.product_url, milk?.sku);
  const items = basket.map(({ sku, quantity }) => {
    const row = data?.find(product => product.sku === sku);
    const oid = String(row?.offer_id ?? '').trim();
    if (!row || !oid || row.sales_unit?.toUpperCase() !== 'EACH') return null;
    return {
      name: [row.brand, row.name].filter(Boolean).join(' '),
      product: { upc: sku, oid, q: String(quantity), qu: 'EACH' },
    };
  });

  const ready = 'https://www.lider.cl/carrito-listo';
  const web = 'https://super.lider.cl/cart';
  const cases = [
    { label: '1 · Ficha', target: productUrl, count: 0,
      hint: 'Comprueba si se abre la ficha de leche entera Colun de 1 L en la app.' },
    { label: '2 · Búsqueda', target: 'https://www.lider.cl/search?q=leche+entera+colun+1+l', count: 0,
      hint: 'Busca resultados para leche entera Colun de 1 L en la app.' },
    { label: '3 · Carrito Listo', target: ready, count: 0,
      hint: 'Observa qué sugiere Líder según tu historial. Convive no envía productos en esta prueba.' },
    { label: '4 · Canasta personalizada', target: ready, count: 3,
      hint: 'Compara con la prueba 3. Solo marca éxito si aparecen los tres productos con las cantidades exactas. El parámetro es experimental.' },
    { label: 'Web · Tres productos', target: web, count: 3, hint: 'Prueba anterior del carro web.' },
    { label: 'Web · Un producto', target: web, count: 1, hint: 'Prueba anterior del carro web.' },
  ];

  return Promise.all(cases.map(async ({ label, hint, target, count }) => {
    const rid = 'convive-' + randomUUID();
    const selection = items.slice(0, count).filter(item => item !== null);
    const lines = selection.map(({ name, product }) => product.q + ' × ' + name);
    if (!target || selection.length !== count) {
      return { label, hint, rid, url: '', qr: '', lines: [] };
    }
    let url = target;
    if (count) {
      // Undocumented experiment. Keep the control free of payload and tracking parameters.
      const cd = selection.map(item => item.product);
      const encoded = Buffer.from(JSON.stringify({ rid, cd })).toString('base64');
      url += '?shoppableAdsCartValue=' + encodeURIComponent(encoded);
    }
    const qr = await QRCode.toDataURL(url, { width: 600, margin: 4, errorCorrectionLevel: 'M' });
    return { label, hint, rid, url, qr, lines };
  }));
}

export type LiderAttempts = Awaited<ReturnType<typeof getLiderLab>>;
