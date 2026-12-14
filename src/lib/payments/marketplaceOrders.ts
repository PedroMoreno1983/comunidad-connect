/**
 * Órdenes de compra del marketplace (migración 20261214170000_marketplace_orders).
 *
 * Cada pago con tarjeta del marketplace corresponde a una orden: quién compra,
 * a quién se le debe, la comisión y si hubo que reembolsar. La idempotencia vive
 * en la orden (una sola activa por artículo), no en el estado del artículo.
 * Todas las escrituras pasan por funciones de la base que bloquean la orden y el
 * artículo en la misma transacción.
 */
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { MarketplaceOrderOpenErrorCode, MarketplaceSaleSplit, PaymentProviderId } from '@/lib/types';

/**
 * Comisión de la plataforma sobre cada venta, en puntos base (100 = 1 %).
 * En 0 hasta que se defina la tarifa: la orden igual deja registrado el reparto.
 */
export const MARKETPLACE_COMMISSION_BPS = 0;

/** Minutos que una orden pendiente reserva el artículo para su comprador. */
export const MARKETPLACE_ORDER_TTL_MINUTES = 30;

/** Prefijo de la referencia de pasarela: MKTORD_<id de la orden>. */
export const MARKETPLACE_ORDER_REFERENCE_PREFIX = 'MKTORD';

export function computeMarketplaceSplit(amount: number, commissionBps: number = MARKETPLACE_COMMISSION_BPS): MarketplaceSaleSplit {
    const total = Math.max(0, Math.round(amount));
    const bps = Number.isFinite(commissionBps) ? Math.min(Math.max(Math.round(commissionBps), 0), 10_000) : 0;
    const commissionAmount = Math.min(total, Math.round((total * bps) / 10_000));
    return { commissionAmount, sellerPayoutAmount: total - commissionAmount };
}

export function marketplaceOrderReference(orderId: string): string {
    return `${MARKETPLACE_ORDER_REFERENCE_PREFIX}_${orderId}`;
}

export function marketplaceOrderSessionId(orderId: string): string {
    return `${MARKETPLACE_ORDER_REFERENCE_PREFIX}:${orderId}`;
}

export class MarketplaceOrderError extends Error {
    constructor(readonly code: MarketplaceOrderOpenErrorCode) {
        super(code);
    }
}

const OPEN_ERROR_CODES: MarketplaceOrderOpenErrorCode[] = [
    'item_not_available', 'item_reserved', 'self_purchase', 'amount_changed', 'invalid_commission',
];

/** Traduce el error de la base al código de negocio (o null si es otro error). */
export function marketplaceOrderErrorCode(error: { message?: string; code?: string } | null | undefined): MarketplaceOrderOpenErrorCode | null {
    if (!error) return null;
    const message = String(error.message || '');
    const known = OPEN_ERROR_CODES.find(code => message.includes(code));
    if (known) return known;
    // Función o tabla inexistente: la migración aún no se aplica. Se cierra el
    // flujo en vez de cobrar sin orden.
    if (error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01') return 'orders_unavailable';
    return null;
}

export async function openMarketplaceOrder(input: { itemId: string; buyerId: string; amount: number }): Promise<string> {
    const split = computeMarketplaceSplit(input.amount);
    const { data, error } = await supabaseAdmin.rpc('marketplace_order_open', {
        p_item_id: input.itemId,
        p_buyer_id: input.buyerId,
        p_amount: Math.round(input.amount),
        p_commission_amount: split.commissionAmount,
        p_ttl_minutes: MARKETPLACE_ORDER_TTL_MINUTES,
    });
    if (error) {
        const code = marketplaceOrderErrorCode(error);
        if (code) throw new MarketplaceOrderError(code);
        throw error;
    }
    if (!data) throw new MarketplaceOrderError('orders_unavailable');
    return String(data);
}

export async function registerMarketplaceCheckout(orderId: string, provider: PaymentProviderId, token: string) {
    const { error } = await supabaseAdmin.rpc('marketplace_order_register_checkout', {
        p_order_id: orderId,
        p_provider: provider,
        p_token: token,
    });
    if (error) console.warn('[marketplace-orders] No se pudo guardar el token del checkout:', error.message);
}

/** Aplica el resultado de la pasarela. Devuelve el estado que informa la base. */
export async function applyMarketplaceProviderResult(input: {
    orderId: string;
    result: string;
    paidAmount: number;
    gatewayReference: string;
}): Promise<string> {
    const { data, error } = await supabaseAdmin.rpc('marketplace_order_apply_provider_result', {
        p_order_id: input.orderId,
        p_result: input.result,
        p_paid_amount: Math.round(input.paidAmount),
        p_gateway_reference: input.gatewayReference.slice(0, 200),
    });
    if (error) throw error;
    return String(data || 'recorded');
}

/** Pago que llega con la referencia antigua MARKET_<id del artículo>, sin orden. */
export async function recordLegacyMarketplacePayment(input: {
    itemId: string;
    result: string;
    paidAmount: number;
    gatewayReference: string;
}): Promise<string> {
    const { data, error } = await supabaseAdmin.rpc('marketplace_order_record_legacy_payment', {
        p_item_id: input.itemId,
        p_result: input.result,
        p_paid_amount: Math.round(input.paidAmount),
        p_gateway_reference: input.gatewayReference.slice(0, 200),
    });
    if (error) throw error;
    return String(data || 'recorded');
}
