const fs = require('node:fs');
const path = require('node:path');
const root = process.cwd();
const failures = [];
const checks = [];
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const expect = (label, condition) => { checks.push(label); if (!condition) failures.push(label); };

const prompt = read('src/lib/coco/system-prompt.ts');
const navigation = read('src/lib/coco/navigation.ts');
// Desde el 21-11-2026 las herramientas de CoCo están divididas en src/lib/coco/tools/.
const tools = [
  'src/lib/coco/tools.ts',
  ...['definitions', 'executors'].flatMap(dir => fs.readdirSync(path.join(root, 'src/lib/coco/tools', dir)).map(name => `src/lib/coco/tools/${dir}/${name}`)),
  'src/lib/coco/tools/shared.ts',
  'src/lib/coco/tools/pendingActions.ts',
].map(read).join(String.fromCharCode(10));
const cocoAgent = read('src/lib/coco/agent.ts');
const groupRoute = read('src/app/api/supermarket/group-orders/route.ts');
const groupDomain = read('src/lib/supermarket/groupOrders.ts');
const groupUi = read('src/components/convivencia/CommunitySupplyPanel.tsx');
const migration = read('supabase/migrations/20260723120000_supermarket_group_wholesale.sql');
const selectedBasketMigration = read('supabase/migrations/20260723143000_supermarket_group_selected_basket.sql');
const superadmin = read('src/app/api/superadmin/communities/route.ts');
const sidebar = read('src/components/cc/Sidebar.tsx');
const supermarketPage = read('src/app/(dashboard)/resident/supermercado/page.tsx');
// 22-11-2026: la comparación de listas vive en el comparador desde el rediseño "primero la tienda".
const comparatorPage = read('src/app/(dashboard)/resident/supermercado/comparador/page.tsx');
const supermarketApi = read('src/app/api/supermarket/route.ts');
const supermarketLive = read('src/lib/supermarket/live.ts');

expect('CoCo exposes the supermarket route', navigation.includes('"/resident/supermercado": "Supermercado"') && !navigation.includes('new Set(["/resident/supermercado"'));
expect('Only residents receive the personal supermarket route', sidebar.includes('{ href: "/resident/supermercado", label: "Supermercado"') && sidebar.includes('roles: ["resident"]'));
expect('CoCo states the external purchase boundary', prompt.includes('Nunca digas que Convive realizo la compra'));
expect('Group mutations require CoCo confirmation', ['create_supermarket_group_order', 'join_supermarket_group_order', 'lock_supermarket_group_order'].every(name => tools.includes(`'${name}'`)));
expect('Group route authenticates a stored profile', groupRoute.includes('getAuthenticatedAgentProfile'));
expect('CoCo forces group purchase commands through mutating tools', ['create_supermarket_group_order', 'join_supermarket_group_order', 'lock_supermarket_group_order'].every(name => cocoAgent.includes(`return '${name}'`)));
expect('Group reads and writes are rate limited', groupRoute.includes('supermarket.group.read') && groupRoute.includes('supermarket.group.write'));
expect('Group writes emit operation audit events', groupRoute.includes('recordOperationEvent') && groupRoute.includes('supermarket.group.${action}'));
expect('Group domain scopes every order to the profile community', groupDomain.includes(".eq('community_id', communityId)"));
expect('Group contributions identify the real user', groupDomain.includes('user_id: userId'));
expect('Only organizer or admin can lock an order', groupDomain.includes("profile.role !== 'admin'"));
expect('Wholesale comparison aggregates requested quantities', groupDomain.includes('quantities[term] = (quantities[term] || 0)'));
expect('Prepared group orders remain visible after they are locked', groupUi.includes('visibleOrders') && groupUi.includes("order.status === 'locked'"));
expect('The exact selected basket is persisted when an order is locked', selectedBasketMigration.includes('selected_items JSONB') && groupDomain.includes('selected_items: selected.items'));
expect('Prepared group orders expose persisted direct product links', groupUi.includes('order.selectedItems') && groupUi.includes('Productos listos para abrir') && groupUi.includes('item.productUrl'));
expect('Personal and community purchases live in separate domains', supermarketPage.includes('Compra en tu supermercado') && !supermarketPage.includes('Compra en comunidad') && groupUi.includes('Compra en comunidad'));
expect('The personal flow reports complete request coverage', comparatorPage.includes('{basket.coveredCount} de {basket.requestedCount} productos') && supermarketApi.includes('requestedCount: requestedItems.length') && supermarketApi.includes('foundCount'));
expect('Missing products remain visible instead of disappearing', comparatorPage.includes('No aparece en el catálogo') && comparatorPage.includes('Comparación con faltantes') && supermarketApi.includes("source: 'missing'"));
expect('Lists support at least fifteen independent search terms', supermarketLive.includes('MAX_SEARCH_TERMS = 20'));
expect('Quantities and optional brands are explained to the shopper', comparatorPage.includes('Respetamos cantidades, unidades y formatos comparables') && comparatorPage.includes('Elegir marca o presentación') && groupUi.includes('Si no indicas cantidad'));
expect('Group orders provide a direct invitation link to community supply', groupUi.includes('/convivencia?lane=abasto&order=') && groupUi.includes('Invitar'));
expect('Prepared group orders expose a per-person settlement', groupDomain.includes('allocateGroupCosts') && groupUi.includes('Quién paga cuánto') && groupUi.includes('Debe pagar a'));
expect('RLS isolates orders, members and items by community', ['supermarket_group_orders_read_community', 'supermarket_group_members_read_community', 'supermarket_group_items_read_community'].every(policy => migration.includes(policy)));
expect('Platform audit is inaccessible to normal authenticated users', migration.includes('REVOKE ALL ON public.platform_operation_events FROM anon, authenticated'));
expect('SuperAdmin lead changes are globally audited', superadmin.includes('superadmin.commercial_lead_status_changed'));

console.log(JSON.stringify({ generatedAt: new Date().toISOString(), passed: failures.length === 0, checks: checks.length, failures }, null, 2));
if (failures.length) process.exitCode = 1;
