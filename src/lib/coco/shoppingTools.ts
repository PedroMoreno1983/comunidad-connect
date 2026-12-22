import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { foldAccents } from '@/lib/supermarket/text';
import { SUPERMARKET_STORES } from '@/lib/supermarket/basket';
import { DEFAULT_DELIVERY_FEE_ESTIMATE, DEFAULT_MAX_STORES, MAX_STORES_LIMIT, mentionsAvoided, optimizeBasket } from '@/lib/supermarket/basketOptimizer';
import { comparePersistedSupermarkets, fetchSupermarketStorePolicies } from '@/lib/supermarket/catalog';
import { MAX_SHOPPING_LIST_CHARS, parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import { LIST_LINK_ONLY_SEPARATOR, savedListKey } from '@/lib/supermarket/savedLists';
import type { BasketOptimizerRequest, BasketOptimizerStoreRule, SupermarketBasketOptimizationRecord, SupermarketMeasurementUnit, SupermarketSearchCandidate } from '@/lib/types';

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

export function supermarketListLink(listId: string, store?: string, onlyTerms?: string[]): string {
    const params = new URLSearchParams({ list: listId });
    if (store) params.set('store', store);
    // Compra repartida: el carro de esta tienda carga solo sus productos.
    if (onlyTerms?.length) params.set('only', onlyTerms.join(LIST_LINK_ONLY_SEPARATOR));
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
    const products = (basket: typeof best) => basket.items.map(item => ({
        pedido: item.requestedTerm,
        producto: item.name,
        cantidad: item.quantity,
        precio_unitario: item.price,
        total: item.lineTotal,
    }));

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
            productos: products(best),
        },
        otras_tiendas: ranked.slice(1).map(basket => ({
            tienda: basket.store,
            total: basket.subtotal,
            completa: basket.complete,
            faltan: basket.missingTerms,
            pedido_minimo: basket.minimumOrder ?? null,
            bajo_el_minimo: basket.belowMinimum,
            ...(items.length <= 10 ? { productos: products(basket) } : {}),
        })),
        enlace: list.id ? `${linkBase}${supermarketListLink(list.id, best.store)}` : null,
        como_seguir: !best.complete
            ? 'Muestra el subtotal y los faltantes. No prometas ahorro ni que alcance el presupuesto.'
            : list.id
            ? 'Muestra el enlace como [Abrir carro en <tienda>](enlace): ahí la lista queda cargada y el botón "Abrir carro" la pasa a la tienda. El pago se hace en el sitio del supermercado.'
            : 'La lista no está guardada: ofrécele guardarla (save_shopping_list) para darle el enlace que abre el carro.',
        sin_coincidencias: comparisons.filter(basket => !basket.coveredCount).map(basket => basket.store),
        nota: 'Precios de catálogo sin despacho. Indica faltantes y mínimos. No recomiendes una compra incompleta o bajo el mínimo. El total final lo confirma la tienda.',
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
 * Deja constancia de la optimización y su ahorro. Si falla (por ejemplo, sin
 * la migración aplicada) la respuesta a la persona sigue igual.
 */
async function recordOptimization(admin: SupabaseClient, row: SupermarketBasketOptimizationRecord): Promise<void> {
    try {
        const { error } = await admin.from('supermarket_basket_optimizations').insert(row);
        if (error) console.warn('[optimize_shopping_list] no se registró la optimización:', error.message);
    } catch (error) {
        console.warn('[optimize_shopping_list] no se registró la optimización:', error);
    }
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
    communityId: string | undefined,
    input: {
        list_id?: unknown; body?: unknown; max_stores?: unknown; budget?: unknown;
        brands?: unknown; avoid?: unknown; stores?: unknown; delivery_fee?: unknown; scale?: unknown;
    },
    linkBase = '',
    source: 'coco' | 'panel' = 'coco',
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
    const brands = textList(input.brands).map(foldAccents);
    const wantedStores = textList(input.stores).map(foldAccents);
    const allowedStores = wantedStores.length
        ? SUPERMARKET_STORES.filter(store => wantedStores.some(name => foldAccents(store) === name))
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
            if (brands.length) {
                const branded = [chosen, ...(alternativesByTerm[term] ?? []).filter(c => c.store === basket.store)]
                    .find(c => c && c.brand && brands.includes(foldAccents(c.brand)) && !mentionsAvoided(c.name, avoid)
                        && (basket.store !== 'Lider' || (c.sku && c.offerId)));
                if (branded) {
                    options.push({ ...branded, store: basket.store });
                    continue;
                }
            }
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
    // Lo que dice la persona manda sobre lo registrado: su comuna y franja.
    const rules: BasketOptimizerStoreRule[] = SUPERMARKET_STORES.map(store => {
        const policy = policies.find(row => row.store === store);
        return {
            store,
            minimumOrder: policy?.minimumOrder,
            deliveryFee: deliveryOverride ?? policy?.deliveryFee,
            freeDeliveryFrom: deliveryOverride !== undefined ? undefined : policy?.freeDeliveryFrom,
        };
    });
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

    const split = plan.stores.length > 1 || plan.status !== 'complete';
    const link = (store: string, terms: string[]) => (
        list.id ? `${linkBase}${supermarketListLink(list.id, store, split ? terms : undefined)}` : null
    );
    const deliveryEstimated = plan.stores.some(store => store.deliveryEstimated)
        || Boolean(result.bestSingleStore?.stores.some(store => store.deliveryEstimated));
    if (source === 'coco') await recordOptimization(admin, {
        user_id: userId,
        community_id: communityId && UUID.test(communityId) ? communityId : null,
        requested_count: items.length,
        covered_count: plan.coveredTerms.length,
        store_count: plan.stores.length,
        max_stores: Math.min(MAX_STORES_LIMIT, Math.max(1, maxStores)),
        total: Math.round(plan.total),
        items_total: Math.round(plan.itemsTotal),
        delivery_total: Math.round(plan.deliveryTotal),
        delivery_estimated: deliveryEstimated,
        stores: plan.stores.map(store => store.store),
        best_single_store: result.bestSingleStore?.stores[0]?.store ?? null,
        best_single_total: result.bestSingleStore ? Math.round(result.bestSingleStore.total) : null,
        savings: result.savingsVsBestSingleStore === null ? null : Math.round(result.savingsVsBestSingleStore),
        proven_optimal: result.provenOptimal,
        constraints: {
            budget: result.budget?.limit ?? null,
            avoid,
            stores: allowedStores ?? null,
            delivery_fee: deliveryOverride ?? null,
            scale,
        },
    });
    return {
        lista: list.title || `${items.length} productos`,
        productos_pedidos: items.length,
        multiplicado_por: scale > 1 ? scale : undefined,
        estado: plan.status === 'complete' ? 'completa' : 'incompleta',
        total: plan.total,
        total_productos: plan.itemsTotal,
        total_despacho: plan.deliveryTotal,
        despacho_estimado: deliveryEstimated,
        compras: plan.stores.map(store => ({
            tienda: store.store,
            subtotal: store.subtotal,
            despacho: store.deliveryFee,
            despacho_estimado: store.deliveryEstimated,
            pedido_minimo: store.minimumOrder ?? null,
            total: store.total,
            enlace: link(store.store, store.items.map(item => item.requestedTerm)),
            productos: (source === 'coco' ? store.items.slice(0, 25) : store.items).map(item => ({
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
        como_seguir: plan.status !== 'complete'
            ? 'Muestra el subtotal y los faltantes. No prometas ahorro ni que alcance el presupuesto.'
            : list.id
            ? 'Muestra cada tienda con su total y sus productos, el ahorro contra la mejor tienda única y lo que no se encontró. Termina con un enlace [Abrir carro en <tienda>](enlace) por tienda: cada uno carga solo los productos de esa tienda. El pago se hace en el sitio del supermercado; nunca digas que ya compraste.'
            : 'La lista no está guardada: ofrécele guardarla (save_shopping_list) para darle los enlaces que abren el carro.',
        nota: `Precios del catálogo de la plataforma; el total final lo confirma la tienda. ${deliveryEstimated ? `El despacho de alguna tienda en la comparación es un estimado de $${(deliveryOverride ?? DEFAULT_DELIVERY_FEE_ESTIMATE).toLocaleString('es-CL')} por tienda: si la persona sabe cuánto le cobran, vuelve a calcular con delivery_fee.` : ''}`.trim(),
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
        const link = raw.match(/\/resident\/supermercado\?list=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:&store=([A-Za-z+%0-9]{2,30}))?(?:&only=([^\s)"'\\&]{1,2000}))?/i);
        if (link) {
            const decode = (value: string) => {
                try { return decodeURIComponent(value.replace(/\+/g, ' ')); } catch { return value; }
            };
            const only = link[3] ? decode(link[3]).split(LIST_LINK_ONLY_SEPARATOR).filter(Boolean) : undefined;
            return supermarketListLink(link[1], link[2] ? decode(link[2]) : undefined, only);
        }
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
