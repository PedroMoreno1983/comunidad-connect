import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPERMARKET_STORES } from '@/lib/supermarket/basket';
import { DEFAULT_DELIVERY_FEE_ESTIMATE, DEFAULT_MAX_STORES, MAX_STORES_LIMIT, mentionsAvoided, optimizeBasket } from '@/lib/supermarket/basketOptimizer';
import { comparePersistedSupermarkets, fetchSupermarketStorePolicies } from '@/lib/supermarket/catalog';
import { MAX_SHOPPING_LIST_CHARS, parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import { savedListKey } from '@/lib/supermarket/savedLists';
import type { BasketOptimizerRequest, BasketOptimizerStoreRule, SupermarketMeasurementUnit, SupermarketSearchCandidate } from '@/lib/types';

/**
 * Compra individual de supermercado para CoCo: comparar la lista en todas las
 * tiendas con el mismo motor que el comparador de la app, y dejar el enlace que
 * abre esa lista lista para cargar el carro. El carro en sí lo abre la persona
 * con un clic: el navegador exige un gesto suyo para abrir la sesión de la tienda.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pedidos de comparar o comprar. El atajo que guarda listas antes del modelo no
 * debe interceptarlos: la persona quiere precios, no confirmar un guardado.
 */
export const SHOPPING_COMPARE_INTENT = /(^|[^\p{L}])(compar\p{L}*|d[oó]nde\s+(me\s+)?sale|m[aá]s\s+barat\p{L}*|haz(me)?\s+la\s+compra|c[oó]mpra(me|lo|la)|precios?)([^\p{L}]|$)/iu;

export function supermarketListLink(listId: string, store?: string): string {
    const params = new URLSearchParams({ list: listId });
    if (store) params.set('store', store);
    return `/resident/supermercado?${params.toString()}`;
}

async function resolveList(admin: SupabaseClient, userId: string, input: { list_id?: unknown; body?: unknown }) {
    const listId = typeof input.list_id === 'string' && UUID.test(input.list_id) ? input.list_id : '';
    const body = typeof input.body === 'string' ? input.body.trim().slice(0, MAX_SHOPPING_LIST_CHARS) : '';
    if (listId) {
        const { data } = await admin.from('supermarket_saved_lists').select('id,title,body').eq('id', listId).eq('user_id', userId).maybeSingle();
        return data ? { id: String(data.id), title: String(data.title || ''), body: String(data.body || '') } : null;
    }
    if (body) {
        // Si ya la guardó, se usa esa para poder dar el enlace.
        const { data } = await admin.from('supermarket_saved_lists').select('id,title').eq('user_id', userId).eq('body_key', savedListKey(body)).maybeSingle();
        return { id: data ? String(data.id) : '', title: data ? String(data.title || '') : '', body };
    }
    const { data } = await admin.from('supermarket_saved_lists').select('id,title,body').eq('user_id', userId)
        .order('updated_at', { ascending: false }).limit(1).maybeSingle();
    return data ? { id: String(data.id), title: String(data.title || ''), body: String(data.body || '') } : null;
}

export async function compareShoppingListForUser(
    admin: SupabaseClient,
    userId: string,
    input: { list_id?: unknown; body?: unknown },
    /** Base absoluta para canales sin enlaces internos (WhatsApp). */
    linkBase = '',
) {
    const list = await resolveList(admin, userId, input);
    if (!list) return { error: 'No encontré una lista. Dime los productos o guárdala primero con save_shopping_list.' };
    const items = parseGroupShoppingList(list.body, true);
    if (!items.length) return { error: 'La lista no tiene productos reconocibles.' };

    const quantities: Record<string, number> = {};
    const units: Record<string, SupermarketMeasurementUnit | undefined> = {};
    for (const item of items) {
        quantities[item.term] = item.quantity;
        units[item.term] = item.unit;
    }
    const terms = items.map(item => item.term);
    const { comparisons } = await comparePersistedSupermarkets(terms, quantities, units);
    const ranked = comparisons.filter(basket => basket.coveredCount > 0);
    if (!ranked.length) return { error: 'No encontré precios vigentes para esos productos. Prueba con nombres más simples.' };
    const best = ranked[0];

    return {
        lista: list.title || `${items.length} productos`,
        productos_pedidos: items.length,
        mejor_opcion: {
            tienda: best.store,
            total: best.subtotal,
            completa: best.complete,
            faltan: best.missingTerms,
            pedido_minimo: best.minimumOrder ?? null,
            bajo_el_minimo: best.belowMinimum,
            productos: best.items.slice(0, 20).map(item => ({
                pedido: item.requestedTerm,
                producto: item.name,
                cantidad: item.quantity,
                total: item.lineTotal,
            })),
        },
        otras_tiendas: ranked.slice(1, 5).map(basket => ({
            tienda: basket.store,
            total: basket.subtotal,
            completa: basket.complete,
            faltan: basket.missingTerms.length,
        })),
        enlace: list.id ? `${linkBase}${supermarketListLink(list.id, best.store)}` : null,
        como_seguir: list.id
            ? 'Muestra el enlace como [Abrir carro en <tienda>](enlace): ahí la lista queda cargada y el botón "Abrir carro" la pasa a la tienda. El pago se hace en el sitio del supermercado.'
            : 'La lista no está guardada: ofrécele guardarla (save_shopping_list) para darle el enlace que abre el carro.',
        nota: 'Precios del catálogo de la plataforma; el total final lo confirma la tienda al abrir el carro.',
    };
}

function positiveNumber(value: unknown): number | undefined {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/[$.\s]/g, '').replace(',', '.')) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function textList(value: unknown): string[] {
    const raw = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : '';
    return raw.split(/[,;\n]+/).map(part => part.trim()).filter(Boolean).slice(0, 12);
}

/**
 * Compra de menor costo total repartiendo la lista entre cadenas. Usa los
 * mismos equivalentes que compare_shopping_list y deja la decisión al
 * optimizador determinista (basketOptimizer.ts): el modelo solo traduce lo que
 * pide la persona a restricciones.
 */
export async function optimizeShoppingListForUser(
    admin: SupabaseClient,
    userId: string,
    input: {
        list_id?: unknown; body?: unknown; max_stores?: unknown; budget?: unknown;
        avoid?: unknown; stores?: unknown; delivery_fee?: unknown; scale?: unknown;
    },
    linkBase = '',
) {
    const list = await resolveList(admin, userId, input);
    if (!list) return { error: 'No encontré una lista. Dime los productos o guárdala primero con save_shopping_list.' };
    const items = parseGroupShoppingList(list.body, true);
    if (!items.length) return { error: 'La lista no tiene productos reconocibles.' };

    const scale = Math.min(10, Math.max(1, Math.round(positiveNumber(input.scale) ?? 1)));
    const quantities: Record<string, number> = {};
    const units: Record<string, SupermarketMeasurementUnit | undefined> = {};
    for (const item of items) {
        quantities[item.term] = item.quantity * scale;
        units[item.term] = item.unit;
    }
    const terms = items.map(item => item.term);
    const avoid = textList(input.avoid);
    const wantedStores = textList(input.stores).map(name => name.toLowerCase());
    const allowedStores = wantedStores.length
        ? SUPERMARKET_STORES.filter(store => wantedStores.some(name => store.toLowerCase().includes(name) || name.includes(store.toLowerCase())))
        : undefined;
    if (wantedStores.length && !allowedStores?.length) {
        return { error: `No reconozco esas tiendas. Puedo comparar en: ${SUPERMARKET_STORES.join(', ')}.` };
    }

    const [{ comparisons, alternativesByTerm }, policies] = await Promise.all([
        comparePersistedSupermarkets(terms, quantities, units),
        fetchSupermarketStorePolicies(),
    ]);

    // Por tienda, el equivalente que eligió el comparador. Si la persona evita
    // algo que ese producto trae, el siguiente equivalente de la misma tienda.
    const excludedByAvoid: Array<{ pedido: string; tienda: string; producto: string }> = [];
    const requests: BasketOptimizerRequest<SupermarketSearchCandidate & { store: string }>[] = terms.map(term => {
        const options: Array<SupermarketSearchCandidate & { store: string }> = [];
        for (const basket of comparisons) {
            const chosen = basket.items.find(item => item.requestedTerm === term);
            if (chosen && !mentionsAvoided(chosen.name, avoid)) {
                options.push({ ...chosen, store: basket.store });
                continue;
            }
            if (chosen) excludedByAvoid.push({ pedido: term, tienda: basket.store, producto: chosen.name });
            if (!avoid.length) continue;
            const fallback = (alternativesByTerm[term] ?? []).find(candidate => (
                candidate.store === basket.store
                && !mentionsAvoided(candidate.name, avoid)
                && (candidate.store !== 'Lider' || (candidate.sku && candidate.offerId))
            ));
            if (fallback) options.push({ ...fallback, store: basket.store });
        }
        return { term, options };
    });

    const deliveryOverride = positiveNumber(input.delivery_fee);
    const rules: BasketOptimizerStoreRule[] = policies.map(policy => ({
        store: policy.store,
        minimumOrder: policy.minimumOrder,
        deliveryFee: deliveryOverride,
    }));
    const maxStores = Math.round(positiveNumber(input.max_stores) ?? DEFAULT_MAX_STORES);
    const result = optimizeBasket(requests, rules, {
        maxStores,
        defaultDeliveryFee: deliveryOverride ?? DEFAULT_DELIVERY_FEE_ESTIMATE,
        allowedStores,
        budget: positiveNumber(input.budget),
    });
    const { plan } = result;
    if (plan.status === 'empty') {
        return { error: 'No encontré precios vigentes para esos productos con esas condiciones. Prueba con nombres más simples o menos restricciones.' };
    }

    const link = (store: string) => (list.id ? `${linkBase}${supermarketListLink(list.id, store)}` : null);
    return {
        lista: list.title || `${items.length} productos`,
        productos_pedidos: items.length,
        multiplicado_por: scale > 1 ? scale : undefined,
        estado: plan.status === 'complete' ? 'completa' : 'incompleta',
        total: plan.total,
        total_productos: plan.itemsTotal,
        total_despacho: plan.deliveryTotal,
        compras: plan.stores.map(store => ({
            tienda: store.store,
            subtotal: store.subtotal,
            despacho: store.deliveryFee,
            despacho_estimado: store.deliveryEstimated,
            pedido_minimo: store.minimumOrder ?? null,
            total: store.total,
            enlace: link(store.store),
            productos: store.items.slice(0, 25).map(item => ({
                pedido: item.requestedTerm,
                producto: item.name,
                cantidad: item.quantity,
                total: item.lineTotal,
            })),
        })),
        no_encontrados: plan.unresolvedTerms,
        excluidos_por_preferencia: excludedByAvoid.slice(0, 10),
        mejor_tienda_unica: result.bestSingleStore ? {
            tienda: result.bestSingleStore.stores[0]?.store,
            total: result.bestSingleStore.total,
            cubre: result.bestSingleStore.coveredTerms.length,
        } : null,
        ahorro_vs_mejor_tienda_unica: result.savingsVsBestSingleStore,
        presupuesto: result.budget ? {
            limite: result.budget.limit,
            alcanza: result.budget.withinBudget,
            excede_por: result.budget.overBy,
        } : null,
        optimo_demostrado: result.provenOptimal,
        tiendas_maximas: Math.min(MAX_STORES_LIMIT, Math.max(1, maxStores)),
        como_seguir: list.id
            ? 'Muestra cada tienda con su total y sus productos, el ahorro contra la mejor tienda única y lo que no se encontró. Si hay más de una tienda, cada enlace [Abrir carro en <tienda>](enlace) abre la lista en esa tienda: dile que cargue ahí solo los productos de esa tienda. El pago se hace en el sitio del supermercado; nunca digas que ya compraste.'
            : 'La lista no está guardada: ofrécele guardarla (save_shopping_list) para darle los enlaces que abren el carro.',
        nota: `Precios del catálogo de la plataforma; el total final lo confirma la tienda. ${plan.stores.some(store => store.deliveryEstimated) ? `El despacho es un estimado de $${(deliveryOverride ?? DEFAULT_DELIVERY_FEE_ESTIMATE).toLocaleString('es-CL')} por tienda: si la persona sabe cuánto le cobran, vuelve a calcular con delivery_fee.` : ''}`.trim(),
    };
}

/**
 * Lista guardada en los últimos minutos. Es la fuente principal para "llévame
 * ahí": al confirmar save_shopping_list, el historial guarda un resumen en vez
 * del resultado de la herramienta, así que el list_id no queda en la conversación.
 */
export async function recentSavedListId(admin: SupabaseClient, userId: string, minutes = 30): Promise<string | undefined> {
    const since = new Date(Date.now() - minutes * 60_000).toISOString();
    const { data } = await admin.from('supermarket_saved_lists').select('id')
        .eq('user_id', userId).gte('updated_at', since)
        .order('updated_at', { ascending: false }).limit(1).maybeSingle();
    return data?.id ? String(data.id) : undefined;
}

/**
 * Enlace completo a la última lista de la conversación, con la tienda si CoCo
 * la recomendó al comparar: "llévame ahí" abre el mismo carro que se mostró.
 */
export function latestShoppingListLink(conversation: Array<{ role: string; content: unknown }>, turns = 8): string | undefined {
    for (let index = conversation.length - 1, seen = 0; index >= 0 && seen < turns; index -= 1, seen += 1) {
        const raw = typeof conversation[index].content === 'string'
            ? conversation[index].content as string
            : JSON.stringify(conversation[index].content);
        const link = raw.match(/\/resident\/supermercado\?list=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:&store=([A-Za-z+%0-9]{2,30}))?/i);
        if (link) return supermarketListLink(link[1], link[2] ? decodeURIComponent(link[2].replace(/\+/g, ' ')) : undefined);
        const id = raw.match(/list_id\\?"\s*:\s*\\?"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
        if (id) return supermarketListLink(id[1]);
    }
    return undefined;
}

/** Lista recién guardada o comparada en la conversación, para "llévame ahí". */
export function latestShoppingListId(conversation: Array<{ role: string; content: unknown }>, turns = 8): string | undefined {
    for (let index = conversation.length - 1, seen = 0; index >= 0 && seen < turns; index -= 1, seen += 1) {
        const raw = typeof conversation[index].content === 'string'
            ? conversation[index].content as string
            : JSON.stringify(conversation[index].content);
        const match = raw.match(/list_id\\?"\s*:\s*\\?"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
            || raw.match(/\/resident\/supermercado\?list=([0-9a-f-]{36})/i);
        if (match) return match[1];
    }
    return undefined;
}
