import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { signHaulmerParams } from '@/lib/services/haulmer';
import { todayInChile } from '@/lib/finance/chileDates';
import { recordOnlineExpensePayment } from '@/lib/payments/recordOnlineExpensePayment';
import { recordOnlineSolidarityContribution } from '@/lib/payments/recordOnlineSolidarityContribution';
import { expensePortionOfOnlinePayment } from '@/lib/payments/onlineExpenseAmount';
import crypto from 'crypto';
import { reconcileParkingPayoutCredits } from '@/lib/parkingPayouts/reconcileCredits';
import { reconcileUnitStatuses } from '@/lib/finance/collectionService';
import {
    applyMarketplaceProviderResult,
    MARKETPLACE_ORDER_REFERENCE_PREFIX,
    recordLegacyMarketplacePayment,
} from '@/lib/payments/marketplaceOrders';

type CallbackParams = Record<string, string>;

function parseCallbackBody(rawBody: string, contentType: string | null): CallbackParams {
    if (contentType?.includes('application/json')) {
        const parsed = JSON.parse(rawBody) as Record<string, unknown>;
        return Object.fromEntries(
            Object.entries(parsed).map(([key, value]) => [key, typeof value === 'string' ? value : String(value ?? '')])
        );
    }

    const params = new URLSearchParams(rawBody);
    return Object.fromEntries(params.entries());
}

function verifyCallbackSignature(params: CallbackParams, secretKey: string): boolean {
    const providedSignature = params.x_signature;
    if (!providedSignature) return false;

    const expectedSignature = signHaulmerParams(params, secretKey);
    const provided = Buffer.from(providedSignature, 'utf8');
    const expected = Buffer.from(expectedSignature, 'utf8');

    return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

// `amount` es lo que se esperaba cobrar (lo fija create-haulmer-link al crear el
// link); lo que informa cada callback va en `paid_amount`. Si el callback pisara
// `amount`, un aviso con otro monto pasaría a ser "lo esperado" en el reintento.
function buildPaymentMetadata(params: CallbackParams) {
    return {
        processor: 'haulmer_tuu',
        payment_reference: params.x_reference,
        account_id: params.x_account_id,
        paid_amount: Number(params.x_amount || 0),
        currency: params.x_currency || 'CLP',
        result: params.x_result,
        message: params.x_message || null,
        gateway_reference: params.x_gateway_reference || null,
        timestamp: params.x_timestamp || null,
        callback_received_at: new Date().toISOString(),
    };
}

export async function GET() {
    return NextResponse.json({
        ok: true,
        service: 'haulmer-tuu-webhook',
        accepts: 'POST application/x-www-form-urlencoded',
        message: 'Webhook activo. Los pagos reales se procesan solo por POST firmado desde Haulmer/Tuu.',
    }, {
        headers: {
            'Cache-Control': 'no-store',
        },
    });
}

async function processExpensePayment(recordId: string, params: CallbackParams, completed: boolean) {
    const { data: expense, error: readError } = await supabaseAdmin
        .from('expenses')
        .select('id,status,amount,unit_id,community_id,payment_metadata')
        .eq('id', recordId)
        .maybeSingle();

    if (readError) throw readError;
    if (!expense) return { status: 'unknown_reference' };

    const communityId = expense.community_id ? String(expense.community_id) : '';
    const unitId = expense.unit_id ? String(expense.unit_id) : '';
    const expenseId = String(expense.id);
    const previousMetadata = expense.payment_metadata && typeof expense.payment_metadata === 'object'
        ? expense.payment_metadata as Record<string, unknown>
        : {};
    const metadata = { ...previousMetadata, ...buildPaymentMetadata(params) };
    const paidAmount = Math.round(Number(metadata.paid_amount || 0));
    const expectedAmount = Math.round(Number(previousMetadata.amount || expense.amount || 0));
    const amountMatches = expectedAmount > 0 && Math.abs(paidAmount - expectedAmount) <= 1;
    const gatewayReference = String(params.x_gateway_reference || params.x_reference || '').trim();
    const paymentReference = gatewayReference ? `haulmer:${gatewayReference}` : `haulmer:${recordId}`;

    // A la cuota va lo que se cobró de ella, no el monto bruto de la cuota: si la
    // unidad ya había abonado una parte, acreditar la cuota entera dejaba un
    // crédito que nadie pagó.
    async function writeUnitPayment() {
        if (!communityId || !unitId) return;
        const amount = expensePortionOfOnlinePayment(previousMetadata, paidAmount);
        if (amount <= 0) {
            console.warn(`[Haulmer] Pago sin porción imputable a la cuota ${recordId}`);
            return;
        }
        await recordOnlineExpensePayment({
            communityId,
            unitId,
            expenseId,
            amount,
            reference: paymentReference,
            paidAt: todayInChile(),
            processor: 'haulmer_tuu',
        });
        await recordOnlineSolidarityContribution({ communityId, expenseId, metadata: previousMetadata, reference: paymentReference });
    }

    if (expense.status === 'paid' && !completed) return { status: 'idempotent' };

    if (completed && !amountMatches) {
        console.warn(`[Haulmer] Monto no coincide para expense ${recordId}: pagado ${metadata.paid_amount}, esperado ${expectedAmount}`);
        const { error } = await supabaseAdmin
            .from('expenses')
            .update({ payment_metadata: { ...metadata, mismatch: true, expected_amount: expectedAmount } })
            .eq('id', recordId);
        if (error) throw error;
        return { status: 'amount_mismatch' };
    }

    // El status de la cuota no se escribe aquí: lo fija reconcileUnitStatuses
    // al registrar el pago, según lo que la unidad efectivamente pagó. Marcarla
    // 'paid' antes de registrar el pago hacía que la conciliación tomara el
    // saldo como pagado por fuera (legacy_settled_amount) y lo sumara dos veces.
    const { error } = await supabaseAdmin
        .from('expenses')
        .update({ payment_metadata: completed ? { ...metadata, status: 'completed' } : metadata })
        .eq('id', recordId);

    if (error) throw error;
    if (completed) await writeUnitPayment();
    return { status: completed ? (expense.status === 'paid' ? 'idempotent' : 'processed') : 'recorded' };
}

/**
 * Compra del marketplace (referencia MKTORD_<id de la orden>). La base bloquea
 * la orden y el artículo, compara el monto y decide: pagada, por reembolsar si
 * el artículo ya no estaba disponible, o fallida. Reintentos son idempotentes.
 */
async function processMarketplaceOrderPayment(orderId: string, params: CallbackParams) {
    const status = await applyMarketplaceProviderResult({
        orderId,
        result: params.x_result || '',
        paidAmount: Number(params.x_amount || 0),
        gatewayReference: marketplaceGatewayReference(params),
    });
    if (status === 'amount_mismatch' || status === 'paid_after_unavailable') {
        console.warn(`[Haulmer] Orden de marketplace ${orderId} por reembolsar: ${status}`);
    }
    return { status };
}

/**
 * Links creados antes de las órdenes (MARKET_<id del artículo>). El cobro se
 * anota igual, como una orden por revisar.
 */
async function processLegacyMarketplacePayment(itemId: string, params: CallbackParams) {
    const status = await recordLegacyMarketplacePayment({
        itemId,
        result: params.x_result || '',
        paidAmount: Number(params.x_amount || 0),
        // Sin referencia de pasarela se usa la del link, para que un reintento
        // no anote el mismo cobro dos veces.
        gatewayReference: marketplaceGatewayReference(params) || `haulmer:${params.x_reference}`,
    });
    return { status };
}

function marketplaceGatewayReference(params: CallbackParams): string {
    const reference = String(params.x_gateway_reference || '').trim();
    return reference ? `haulmer:${reference}` : '';
}

/**
 * Arriendo de estacionamiento (referencia PARKING_<id del cobro>). La base
 * compara el monto pagado con el del libro y solo entonces marca el cobro como
 * pagado; reintentos del webhook son idempotentes.
 */
async function processParkingPayment(chargeId: string, params: CallbackParams) {
    const { data, error } = await supabaseAdmin.rpc('parking_charge_apply_provider_result', {
        p_charge_id: chargeId,
        p_result: params.x_result || '',
        p_paid_amount: Math.round(Number(params.x_amount || 0)),
        p_gateway_reference: String(params.x_gateway_reference || params.x_reference || '').slice(0, 200),
    });
    if (error) throw error;
    const status = String(data || 'recorded');
    if (status === 'processed') {
        // El pago abre la liquidación al dueño; si fue un abono a sus gastos
        // comunes, se recalcula el estado de su unidad. Nunca rompe el webhook.
        try {
            const { data: charge } = await supabaseAdmin
                .from('parking_charges').select('community_id').eq('id', chargeId).maybeSingle();
            if (charge?.community_id) {
                await reconcileParkingPayoutCredits(String(charge.community_id), reconcileUnitStatuses);
            }
        } catch (reconcileError) {
            console.error('[Haulmer] No se pudo recalcular la unidad abonada por el arriendo', reconcileError);
        }
    }
    return { status };
}

export async function POST(req: Request) {
    const limited = await enforceDistributedRateLimit(req, 'webhooks.haulmer', { limit: 180, windowMs: 60_000 });
    if (limited) return limited;

    const secretKey = process.env.HAULMER_SECRET_KEY?.trim() || process.env.HAULMER_WEBHOOK_SECRET?.trim();
    if (!secretKey) {
        console.error('[Haulmer] HAULMER_SECRET_KEY env var not set');
        return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
    }

    try {
        const rawBody = await req.text();
        const params = parseCallbackBody(rawBody, req.headers.get('content-type'));

        if (!verifyCallbackSignature(params, secretKey)) {
            return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
        }

        const configuredAccountId = process.env.HAULMER_ACCOUNT_ID?.trim();
        if (configuredAccountId && params.x_account_id !== configuredAccountId) {
            return NextResponse.json({ error: 'Invalid account id' }, { status: 401 });
        }

        const reference = params.x_reference;
        if (!reference) {
            return NextResponse.json({ error: 'Missing x_reference' }, { status: 400 });
        }

        const [type, ...rest] = reference.split('_');
        const recordId = rest.join('_');
        const completed = params.x_result === 'completed';

        let result: { status: string };
        if ((type === 'EXP' || type === 'FEE') && recordId) {
            result = await processExpensePayment(recordId, params, completed);
        } else if (type === MARKETPLACE_ORDER_REFERENCE_PREFIX && recordId) {
            result = await processMarketplaceOrderPayment(recordId, params);
        } else if (type === 'MARKET' && recordId) {
            result = await processLegacyMarketplacePayment(recordId, params);
        } else if (type === 'PARKING' && recordId) {
            result = await processParkingPayment(recordId, params);
        } else {
            result = { status: 'ignored' };
        }

        return NextResponse.json({ received: true, status: result.status });
    } catch (error) {
        console.error('[Haulmer] Webhook processing failed:', error);
        return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
    }
}
