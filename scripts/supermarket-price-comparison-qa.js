const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
const { loadEnvFile } = require('./load-env');

loadEnvFile();

const root = path.resolve(__dirname, '..');
// 20-11-2026: Tottus vuelve a la búsqueda y la comparación, sin carro (Cloudflare).
// 03-12-2026: Tottus recupera el carro asistido desde el worker del VPS.
const visibleStores = ['Jumbo', 'Santa Isabel', 'Lider', 'Unimarc', 'Tottus', 'aCuenta'];
const hiddenStores = ['Irurzun'];
const sampleTerms = ['arroz', 'leche', 'aceite', 'huevos', 'papel', 'fideos'];
const report = {
  generatedAt: new Date().toISOString(),
  passed: false,
  live: process.env.LIVE_SUPERMARKET_COMPARISON === '1',
  checks: [],
  stores: [],
};

function assert(condition, message, details = {}) {
  if (!condition) throw Object.assign(new Error(message), { details });
  report.checks.push({ message, details });
}

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function pathContainsFiles(relativePath) {
  const absolutePath = path.join(root, relativePath);
  if (!fs.existsSync(absolutePath)) return false;
  if (!fs.statSync(absolutePath).isDirectory()) return true;
  return fs.readdirSync(absolutePath).length > 0;
}

function assertReplacementIntegrity() {
  const page = read('src/app/(dashboard)/resident/supermercado/page.tsx');
  const comparador = read('src/app/(dashboard)/resident/supermercado/comparador/page.tsx');
  const basket = read('src/lib/supermarket/basket.ts');
  const prompt = read('src/lib/coco/system-prompt.ts');
  const handoffRoute = read('src/app/api/supermarket/cart-handoff/route.ts');
  const cartButton = read('src/components/resident/supermarket/RemoteCartButton.tsx');
  const directHandoff = read('src/lib/supermarket/directHandoff.ts');
  const remoteCart = read('src/lib/supermarket/remoteCart.ts');
  const worker = read('services/supermarket-cart-worker/src/server.mjs');
  const compose = read('services/supermarket-cart-worker/compose.yaml');
  const packageJson = read('package.json');

  for (const store of visibleStores) {
    assert(page.includes(store), `La compra por tienda ofrece ${store}.`);
  }
  for (const store of hiddenStores) {
    assert(!page.includes(store), `La compra por tienda no menciona ${store}.`);
    assert(!comparador.includes(store), `El comparador no menciona ${store}.`);
  }
  assert(basket.includes("export const SUPERMARKET_STORES = ['Jumbo', 'Santa Isabel', 'Lider', 'Unimarc', 'Tottus', 'aCuenta']"), 'Las cadenas visibles incluyen Tottus y no Irurzun.');
  assert(basket.includes("export const HIDDEN_SUPERMARKET_STORES = ['Irurzun']"), 'Irurzun queda fuera de la compra.');
  assert(!basket.includes('NO_CART_SUPERMARKET_STORES'), 'Ninguna cadena visible queda sin carro: Tottus también se carga desde Convive.');
  assert(!handoffRoute.includes('NO_CART_SUPERMARKET_STORES'), 'El traspaso del carro ya no rechaza Tottus de antemano.');
  assert(remoteCart.includes("store === 'Tottus' && !await workerSupportsTottus("), 'El carro de Tottus pasa por el worker solo si este lo anuncia.');
  assert(remoteCart.includes("payload.features.includes('tottus-assisted-cart-v1')"), 'El servidor exige la capacidad tottus-assisted-cart-v1 del worker.');
  assert(remoteCart.includes('El carro asistido de Tottus no está disponible ahora.'), 'Sin worker compatible, Tottus responde con su motivo en vez de fallar.');
  assert(/features: \[[^\]]*'tottus-assisted-cart-v1'/.test(worker), 'El worker anuncia el carro asistido de Tottus en /health.');
  assert(read('services/supermarket-cart-worker/src/stores.mjs').includes('Tottus: {'), 'El worker sabe operar la tienda de Tottus.');
  assert(prompt.includes('Irurzun no se ofrece'), 'CoCo tiene prohibido ofrecer Irurzun.');
  assert(!prompt.includes('aCuenta e Irurzun'), 'CoCo ya no lista Irurzun entre las cadenas de compra.');
  assert(handoffRoute.includes('SUPERMARKET_STORES'), 'El traspaso del carro solo acepta cadenas visibles.');
  assert(comparador.includes('data-testid="store-comparison-row"'), 'La comparación usa una hilera única de supermercados.');
  assert(comparador.includes('<Drone'), 'La interfaz distingue despacho con iconografía vectorial.');
  assert(comparador.includes('Una canasta incompleta nunca gana'), 'La interfaz explica el criterio de recomendación.');
  assert(basket.includes('const availableComparisons = comparisons.filter'), 'Solo canastas con productos participan de la recomendación.');
  assert(basket.includes('bestAvailable: availableComparisons[0] ?? null'), 'Una tienda vacía no puede ser la mejor disponible.');
  assert(page.includes('<RemoteCartButton'), 'La canasta elegida ofrece traspaso al carro remoto.');
  assert(comparador.includes('<RemoteCartButton'), 'El comparador también ofrece traspaso al carro remoto.');
  assert(cartButton.includes('prepareHandoff'), 'El control prepara el carro antes de abrir la tienda.');
  assert(directHandoff.includes('/checkout/cart/add?'), 'Las cadenas compatibles usan su checkout oficial.');
  assert(remoteCart.includes("mode: 'remote_browser'"), 'Las cadenas compatibles convergen en una sesión web remota.');
  assert(worker.includes('/auth/v1/user'), 'El worker valida nuevamente la sesión de Convive.');
  assert(worker.includes('HttpOnly; Secure; SameSite=Lax'), 'El visor usa una cookie temporal protegida.');
  assert((compose.match(/^  browser-[123]:/gm) || []).length === 3, 'El VPS limita la capacidad a tres navegadores aislados.');
  assert(!packageJson.includes('@capgo/capacitor-inappbrowser'), 'El traspaso dejó de depender de una ventana móvil nativa.');

  const removedPaths = [
    'extensions/convive-cart-loader',
    'public/convive-cart-loader.zip',
    'public/downloads/convive-cart-loader.zip',
    'src/app/(dashboard)/resident/supermercado/cargador',
    'src/app/api/supermarket/cart-url',
    'src/components/resident/supermarket/CartLoaderButton.tsx',
    'src/components/resident/supermarket/ManagedCartButton.tsx',
    'src/hooks/useSupermarketCartLoader.ts',
    'src/lib/supermarketManagedCart.ts',
    'src/lib/supermarket/managedCart.ts',
  ];
  for (const relativePath of removedPaths) {
    assert(!pathContainsFiles(relativePath), `Se eliminó ${relativePath}.`);
  }
  assert(!packageJson.includes('qa:supermarket-cart-loader'), 'Los comandos del cargador salieron del proyecto.');
  assert(!page.includes('convive-cart-loader'), 'La interfaz ya no detecta la extensión antigua.');
  assert(!cartButton.includes('chrome.runtime'), 'El traspaso no depende de una extensión Chrome.');
  assert(!cartButton.includes('Capacitor'), 'El traspaso tampoco depende de una app nativa.');
}

async function countRows(query) {
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

async function verifyLiveCatalogs() {
  if (!report.live) return;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Faltan credenciales Supabase para la prueba real.');

  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const cutoff = new Date(Date.now() - 96 * 60 * 60 * 1000).toISOString();

  for (const store of visibleStores) {
    const usable = await countRows(admin
      .from('supermarket_products')
      .select('id', { count: 'exact', head: true })
      .eq('store', store)
      .eq('in_stock', true)
      .gt('price', 0)
      .gte('last_seen_at', cutoff));

    const sampleHits = [];
    for (const term of sampleTerms) {
      const { data, error } = await admin
        .from('supermarket_products')
        .select('name,price,last_seen_at')
        .eq('store', store)
        .eq('in_stock', true)
        .gt('price', 0)
        .gte('last_seen_at', cutoff)
        .ilike('name', `%${term}%`)
        .order('price', { ascending: true })
        .limit(1);
      if (error) throw error;
      if (data?.[0]) sampleHits.push({ term, name: data[0].name, price: data[0].price });
    }

    let fallbackProducts = [];
    if (sampleHits.length === 0) {
      const { data, error } = await admin
        .from('supermarket_products')
        .select('name,price,last_seen_at')
        .eq('store', store)
        .eq('in_stock', true)
        .gt('price', 0)
        .gte('last_seen_at', cutoff)
        .order('last_seen_at', { ascending: false })
        .limit(10);
      if (error) throw error;
      fallbackProducts = data ?? [];
    }

    report.stores.push({ store, usable, sampleHits, fallbackProducts });
    assert(usable > 0, `${store} tiene productos vigentes utilizables.`, { usable });
    assert(sampleHits.length > 0, `${store} respondió al menos un producto de la lista de control.`, {
      sampleHits,
      fallbackProducts,
    });
  }
}

async function main() {
  assertReplacementIntegrity();
  await verifyLiveCatalogs();
  report.passed = true;
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => {
  console.error(JSON.stringify({
    ...report,
    passed: false,
    error: error.message,
    details: error.details ?? {},
  }, null, 2));
  process.exit(1);
});
