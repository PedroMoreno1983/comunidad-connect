import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { productUrlForStore } from '@/lib/supermarket/productUrl';
import { liderSearch } from '@/lib/supermarket/liderShopping';
import { getSupabaseUserClient } from '@/lib/server/agentIdentity';

export async function getLiderMetrics() {
  try {
    const client = await getSupabaseUserClient();
    const { data: { session } } = await client.auth.getSession();
    if (!session?.access_token) return null;
    const base = process.env.SUPERMARKET_CART_WORKER_URL || 'https://cart.conviveconnect.com';
    const response = await fetch(base.replace(/\/+$/, '') + '/v1/lider/metrics', {
      headers: { Authorization: 'Bearer ' + session.access_token },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const labels = {
      sessions: 'Sesiones iniciadas', resumed: 'Reaperturas de sesión', challenges: 'Verificaciones solicitadas',
      stopped: 'Cargas detenidas por repetición', completed: 'Carros completos', failed: 'Fallos del visor',
      checked: 'Productos en revisión final', verified: 'Cantidades exactas', excess: 'Cantidades excedidas',
      searches: 'Búsquedas por falla de ficha', unresolved: 'Fichas sin coincidencia comprable',
    };
    const values = Object.entries(labels).filter(([key]) => key in data).map(([key, label]) => ({ label, value: Number(data[key]) }));
    if (!values.every(row => Number.isSafeInteger(row.value) && row.value >= 0)) return null;
    return { values, since: new Date(data.startedAt).toLocaleString('es-CL', { timeZone: 'America/Santiago' }) };
  } catch {
    return null;
  }
}

const basket = [
  { sku: '00780292077754', quantity: 2, label: 'Leche entera Colun 1 L' },
  { sku: '00780161000162', quantity: 1, label: 'Coca-Cola Original 1,5 L' },
  { sku: '00780142025014', quantity: 3, label: 'Arroz Tucapel grado 1 grano largo 1 kg' },
];

const largeBasket = [
  ...basket,
  { sku: '00040000722696', quantity: 1 },
  { sku: '00780012017027', quantity: 2 },
  { sku: '00780150500124', quantity: 1 },
  { sku: '00750043525834', quantity: 1 },
  { sku: '00780193002224', quantity: 2 },
  { sku: '00068635260538', quantity: 1 },
  { sku: '00844529171991', quantity: 3 },
  { sku: '00780265100001', quantity: 2 },
  { sku: '00076445115008', quantity: 1 },
  { sku: '00780015908174', quantity: 1 },
  { sku: '00780298500127', quantity: 1 },
  { sku: '00780465553964', quantity: 1 },
];

function buildPrompts(products: Map<string, string>) {
  const rows = largeBasket.map(({ sku, quantity }) => ({
    sku, quantity, name: products.has(sku) ? basket.find(item => item.sku === sku)?.label ?? products.get(sku) : undefined,
  }));
  const small = rows.slice(0, basket.length);
  const simple = small.map(item => item.quantity + ' × ' + item.name);
  const table = (count: number, codes = false) => [
    'Cantidad | Producto, marca y formato' + (codes ? ' | SKU' : ''),
    ...rows.slice(0, count).map(item => item.quantity + ' | ' + item.name + (codes ? ' | ' + item.sku : '')),
  ].join('\n');
  const request = 'Agrega al carro exactamente estos productos. Si falta alguno, avísame sin sustituirlo. No finalices la compra.';
  return [
    { title: 'Lista simple', body: simple.join('\n') },
    { title: 'Lista estructurada', body: table(3) },
    { title: 'Lista con SKU', body: table(3, true) },
    { title: 'Pedido conversacional', body: 'Para esta semana necesito ' + simple.slice(0, 2).join(', ') +
      ' y ' + simple[2] + '. ¿Puedes mostrarme las cantidades y el total?' },
    { title: 'Canasta de 15 productos', body: table(15) },
  ].map(({ title, body }, index) => {
    const selection = index === 4 ? rows : small;
    const missing = selection.filter(item => !item.name).length;
    return {
      title, missing, count: selection.length,
      units: selection.reduce((total, item) => total + item.quantity, 0),
      text: missing ? '' : request + '\n\n' + body,
    };
  });
}

export async function getLiderLab() {
  const cutoff = new Date(Date.now() - 21 * 86400000).toISOString();
  const { data } = await getSupabaseAdmin()
    .from('supermarket_products')
    .select('sku, offer_id, sales_unit, name, brand, product_url')
    .eq('store', 'Lider').eq('in_stock', true).gt('price', 0)
    .gte('last_seen_at', cutoff).in('sku', largeBasket.map(item => item.sku));

  const products = new Map<string, string>();
  for (const row of data ?? []) {
    if (row.sales_unit?.toUpperCase() === 'EACH' && row.name?.trim()) {
      products.set(row.sku, [row.brand, row.name].filter(Boolean).join(' ').replace(/\s+/g, ' '));
    }
  }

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
  const terms = ['leche entera Colun 1 L', 'Coca-Cola Original 1500 ml', 'arroz Tucapel grado 1 1 kg'];
  const searches = [
    { label: 'Separados por comas', query: terms.join(', ') },
    { label: 'Una línea por producto', query: terms.join('\n') },
    { label: 'Pedido con cantidades', query: 'Busco 2 leches enteras Colun de 1 L, 1 Coca-Cola Original de 1500 ml y 3 bolsas de arroz Tucapel grado 1 de 1 kg' },
  ].map(({ label, query }) => ({ label, target: liderSearch(query), count: 0, hint: query }));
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
    ...searches,
  ];

  const attempts = await Promise.all(cases.map(async ({ label, hint, target, count }) => {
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
  return { attempts, prompts: buildPrompts(products) };
}

type Lab = Awaited<ReturnType<typeof getLiderLab>>;
export type LiderAttempts = Lab['attempts'];
export type LiderPrompts = Lab['prompts'];
