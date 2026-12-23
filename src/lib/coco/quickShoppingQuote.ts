import 'server-only';

import { compareProduct, observedDate, referenceOnly } from '@/lib/supermarket/productComparison';
import { paperQuote } from '@/lib/supermarket/paper';
import type { SupabaseClient } from '@supabase/supabase-js';
import { compareBasketDecisions, parseBasketDecisionAmount } from '@/lib/supermarket/basketDecision';
import { comparePersistedSupermarkets } from '@/lib/supermarket/catalog';
import { parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import { supermarketListLink } from './shoppingTools';

const AMOUNT = String.raw`\$?\s*(\d{1,3}(?:\.\d{3}){1,2}|\d{1,9})`;
const COMMAND = new RegExp(
    String.raw`^(?:compara|recalcula|compara precios de) mi (?:[úu]ltima lista(?: guardada)?|lista guardada)(?: (?:con un m[áa]ximo de|con presupuesto de|hasta) ${AMOUNT})?(?:[,]? (?:con )?despacho de ${AMOUNT} por tienda)?[.!]?$`,
    'iu',
);
const MAX_QUICK_ITEMS = 25;

export function parseQuickShoppingQuote(message: string): { budget?: number; deliveryFee?: number; detail?: string } | null {
    const text = message.trim().normalize('NFC');
    if (/^compara mi (?:[úu]ltima )?lista(?: guardada)? producto por producto[.!]?$/iu.test(text)) return { detail: '' };
    // Acepta solo instrucciones de presentación o de solo lectura después de la
    // lista. Una restricción de compra o de presupuesto debe llegar al agente.
    const simple = text.replace(/(?:[.!]\s*(?:solo (?:lectura|(?:precios(?: de productos equivalentes)? y )?totales por tienda|productos equivalentes)|no guardes (?:la )?listas?(?: ni cargues (?:el )?carros?)?))+[.!]?$/iu, '');
    const products = /^compara (?:producto por producto\s*:\s*|precios de |en (?:todos los )?supermercados(?: de chile)?[ :]+(?=\d))([\s\S]+?)\s*(?:en (?:todos los )?supermercados)?[.!]?$/iu.exec(simple)?.[1];
    if (products && !/\b(?:listas?|presupuesto|despacho|hasta|carros?|compra|guarda|guardes|env[ií]a|alergia|entre|versus|vs|grupal|comunitaria|excepto|solo)\b|[$?]|[.!]\s/iu.test(products)) {
        return { detail: products.replace(/\s+y\s+/giu, ', ') };
    }
    const match = COMMAND.exec(message.trim().normalize('NFC').replace(/[^\S\r\n]+/g, ' '));
    if (!match) return null;
    const budget = match[1] === undefined ? undefined : parseBasketDecisionAmount(match[1]);
    const deliveryFee = match[2] === undefined ? undefined : parseBasketDecisionAmount(match[2]);
    return { budget, deliveryFee };
}

const money = (clp: number) => `$${Math.round(clp).toLocaleString('es-CL')}`;
type QuickMetric = { reply: string; listMs: number; catalogMs?: number; optimizerMs?: number };

export async function quoteLatestSavedShoppingList(
    admin: SupabaseClient,
    userId: string,
    { budget, deliveryFee, detail }: NonNullable<ReturnType<typeof parseQuickShoppingQuote>>,
): Promise<QuickMetric> {
    const listStart = performance.now();
    const { data, error } = detail ? { data: { id: '', body: detail }, error: null } : await admin.from('supermarket_saved_lists').select('id,body')
        .eq('user_id', userId).order('updated_at', { ascending: false })
        .order('id', { ascending: false }).limit(1).maybeSingle();
    const listMs = performance.now() - listStart;
    if (error) return { listMs, reply: 'No pude consultar tus listas guardadas. Intenta de nuevo.' };
    if (!data) return { listMs, reply: 'No tienes una lista guardada. Guarda una en Supermercado y luego dime «Compara mi última lista».' };

    const link = detail ? '[Abrir Supermercado](/resident/supermercado)' : `[Abrir mi lista guardada](${supermarketListLink(String(data.id))})`;
    const requested = parseGroupShoppingList(String(data.body || ''), true);
    if (!requested.length || requested.length > MAX_QUICK_ITEMS) return {
        listMs,
        reply: requested.length
            ? `La comparación rápida admite hasta ${MAX_QUICK_ITEMS} productos. ${link} para comparar la lista completa en Supermercado.`
            : `No encontré productos reconocibles en tu última lista. ${link} para revisarla.`,
    };
    if (budget !== undefined && deliveryFee === undefined) return {
        listMs,
        reply: `Para saber si cabe en ${money(budget)}, necesito el despacho. Si es el mismo en todas las tiendas, dime, por ejemplo: «Recalcula mi última lista hasta ${money(budget)}, con despacho de $3.500 por tienda». Si las tarifas varían o no las sabes, puedes revisarlas por tienda en el comparador. ${link}.`,
    };

    const catalogStart = performance.now();
    const comparison = await comparePersistedSupermarkets(
        requested.map(item => item.term),
        Object.fromEntries(requested.map(item => [item.term, item.quantity])),
        Object.fromEntries(requested.map(item => [item.term, item.unit])),
        { freshOnly: detail === undefined },
    ).catch(() => null);
    const catalogMs = performance.now() - catalogStart;
    if (!comparison) return { listMs, catalogMs, reply: `No pude consultar el catálogo. ${link} para volver a comparar; no hay un precio nuevo confirmado.` };
    const baskets = comparison.comparisons;
    if (detail !== undefined) {
        const lines = requested.map(({ term, quantity, unit }) => {
            const { offers, missing } = compareProduct(term, baskets, comparison.alternativesByTerm?.[term]);
            return ['**' + term + ' · ' + quantity + (unit || '') + '**', ...offers.map(i => {
                const when = observedDate(i);
                const paper = paperQuote(i);
                const manual = referenceOnly(i) ? ' · solo referencia, sin carro directo' : '';
                const promo = i.lineTotal < i.quantity * i.price ? ' con promoción' : '';
                return '- ' + i.store + ' · ' + i.name + ' · ' + i.quantity + ' × ' + money(i.price)
                    + ' → ' + money(i.lineTotal) + promo + ' (' + when + ')' + manual
                    + (paper ? ' · ' + paper.note : '');
            }), missing.length && 'Sin coincidencia confirmada en ' + missing.join(', '),
            ...(comparison.referencesByTerm?.[term] ?? []).filter(r => missing.includes(r.store)).map(r =>
                'Fuera del total · ' + r.store + ' · ' + r.name + ' (' + r.reason + ') · '
                + (r.byWeight ? r.count + ' × ' + money(r.price) + ' = ' : 'precio del envase ')
                + money(r.amount) + ' (' + observedDate(r) + ')'),
            ].filter(Boolean).join('\n');
        });
        const totals = baskets.map(basket => {
            if (!basket.items.length) return '- ' + basket.store + ' · Sin productos confirmados';
            const minimum = basket.belowMinimum && basket.minimumOrder ? ' · bajo el mínimo de ' + money(basket.minimumOrder) : '';
            const label = basket.complete ? 'Total' : 'Subtotal parcial';
            const missing = basket.complete ? '' : ' · falta ' + basket.missingTerms.join(', ');
            return '- ' + basket.store + ' · ' + label + ' ' + money(basket.subtotal) + missing + minimum;
        });
        return { listMs, catalogMs, reply: lines.join('\n\n') + '\n\n**Totales de catálogo por tienda**\n' + totals.join('\n')
            + '\n\nPrecios observados en las fechas indicadas, sin despacho. Las marcas y formatos pueden variar. Confirma precio y stock en la tienda. ' + link };
    }
    const optimizeStart = performance.now();
    const decision = compareBasketDecisions({
        requested, baskets,
        sources: baskets.filter(basket => basket.items.length > 0).map(basket => ({ store: basket.store, status: 'ok' })),
        deliveryByStore: deliveryFee === undefined ? {} : Object.fromEntries(baskets.map(basket => [basket.store, deliveryFee])),
        budget,
        now: Date.now(),
    });
    const metrics = { listMs, catalogMs, optimizerMs: performance.now() - optimizeStart };
    if (decision.status !== 'ready') {
        const reply = decision.status === 'over_budget' && budget !== undefined
            ? `No encontré una canasta completa de hasta ${money(budget)} con el despacho indicado y los precios recientes del catálogo.`
            : 'No encontré una canasta completa con precios recientes en hasta dos tiendas. No te voy a mostrar un subtotal parcial como si fuera el total.';
        return { ...metrics, reply: `${reply} ${link} para revisar alternativas.` };
    }

    const plan = decision.cheapest;
    const description = plan.stores.map(store => `${store.store} (${store.items.length} ${store.items.length === 1 ? 'producto' : 'productos'})`).join(' + ');
    const totalLabel = deliveryFee === undefined ? 'en productos, sin contar despacho' : `en total con el despacho que indicaste (${money(deliveryFee)} por tienda)`;
    const simpler = decision.simpler
        ? ` En un solo pedido: ${decision.simpler.stores[0].store} por ${money(decision.simpler.total)} con el mismo criterio.`
        : '';
    const assignments = plan.stores.length > 1
        ? `\n\n${plan.stores.map(store => `- **${store.store}:** ${store.items.map(item => item.requestedTerm).join(', ')}`).join('\n')}`
        : '';
    return {
        ...metrics,
        reply: `Para tu última lista guardada, la opción más barata que encontré con precios recientes es **${description}**: **${money(plan.total)}** ${totalLabel}.${simpler}${assignments}\n\nLa tienda confirma el stock y el precio final. ${link} para revisar los productos. No se cargó ningún carro ni se hizo ningún pedido.`,
    };
}
