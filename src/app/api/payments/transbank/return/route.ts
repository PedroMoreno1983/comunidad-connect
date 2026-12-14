import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { PUBLIC_SITE_URL } from '@/lib/config';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { todayInChile } from '@/lib/finance/chileDates';
import { recordOnlineExpensePayment } from '@/lib/payments/recordOnlineExpensePayment';
import { recordOnlineSolidarityContribution } from '@/lib/payments/recordOnlineSolidarityContribution';
import { expensePortionOfOnlinePayment } from '@/lib/payments/onlineExpenseAmount';
import { applyMarketplaceProviderResult, recordLegacyMarketplacePayment } from '@/lib/payments/marketplaceOrders';
import { commitTransbankTransaction, isTransbankAuthorized, parseTransbankSession } from '@/lib/payments/transbank';

export const runtime = 'nodejs';

function redirectTo(url: string, params: Record<string, string>) {
    const target = new URL(url);
    for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
    return NextResponse.redirect(target);
}

function fallbackUrl() {
    return `${PUBLIC_SITE_URL}/expenses`;
}

async function handleReturn(token: string | null, aborted: boolean) {
    if (aborted || !token) {
        return redirectTo(fallbackUrl(), { payment: 'cancelled' });
    }

    const commit = await commitTransbankTransaction(token);
    const session = parseTransbankSession(commit.sessionId);
    if (!session) {
        return redirectTo(fallbackUrl(), { payment: 'failed' });
    }

    if (session.type === 'expense') {
        const { data: expense, error } = await supabaseAdmin
            .from('expenses')
            .select('id, status, amount, unit_id, community_id, payment_metadata')
            .eq('id', session.recordId)
            .maybeSingle();
        if (error) throw error;
        if (!expense) return redirectTo(fallbackUrl(), { payment: 'failed' });

        const metadata = expense.payment_metadata && typeof expense.payment_metadata === 'object'
            ? expense.payment_metadata as Record<string, unknown>
            : {};
        const appReturn = typeof metadata.app_return_url === 'string' && metadata.app_return_url
            ? metadata.app_return_url
            : fallbackUrl();
        const expected = Math.round(Number(metadata.amount || expense.amount || 0));
        const amountMatches = expected > 0 && Math.abs(commit.amount - expected) <= 1;

        if (!isTransbankAuthorized(commit)) {
            return redirectTo(appReturn, { payment: 'failed', expenseId: expense.id });
        }
        if (!amountMatches) {
            // Transbank cobró, pero otro monto: se deja constancia para revisión
            // en vez de perder el rastro del cobro.
            console.warn(`[payments/transbank/return] Monto no coincide para expense ${expense.id}: pagado ${commit.amount}, esperado ${expected}`);
            const { error: mismatchError } = await supabaseAdmin
                .from('expenses')
                .update({ payment_metadata: { ...metadata, processor: 'transbank_webpay', paid_amount: commit.amount,
                    mismatch: true, expected_amount: expected, buy_order: commit.buyOrder,
                    authorization_code: commit.authorizationCode } })
                .eq('id', expense.id);
            if (mismatchError) throw mismatchError;
            return redirectTo(appReturn, { payment: 'failed', expenseId: expense.id });
        }

        // El status de la cuota lo fija reconcileUnitStatuses al registrar el
        // pago (ver webhook de Haulmer): aquí solo se guarda la confirmación.
        const { error: updateError } = await supabaseAdmin
            .from('expenses')
            .update({
                payment_metadata: {
                    ...metadata,
                    processor: 'transbank_webpay',
                    status: 'completed',
                    paid_amount: commit.amount,
                    authorization_code: commit.authorizationCode,
                    buy_order: commit.buyOrder,
                    committed_at: new Date().toISOString(),
                },
            })
            .eq('id', expense.id);
        if (updateError) throw updateError;

        // A la cuota va lo que se cobró de ella, no expenses.amount.
        const expensePortion = expensePortionOfOnlinePayment(metadata, commit.amount);
        if (expensePortion > 0) {
            await recordOnlineExpensePayment({
                communityId: String(expense.community_id),
                unitId: String(expense.unit_id),
                expenseId: expense.id,
                amount: expensePortion,
                reference: `transbank:${commit.buyOrder || token}`,
                paidAt: todayInChile(),
                processor: 'transbank_webpay',
            });
        } else {
            console.warn(`[payments/transbank/return] Pago sin porción imputable a la cuota ${expense.id}`);
        }
        await recordOnlineSolidarityContribution({
            communityId: String(expense.community_id),
            expenseId: expense.id,
            metadata,
            reference: `transbank:${commit.buyOrder || token}`,
        });

        return redirectTo(appReturn, { payment: 'return', expenseId: expense.id });
    }

    // Marketplace: el resultado se aplica a la orden de compra en la base, que
    // bloquea orden y artículo y decide si queda pagada o por reembolsar.
    const marketReturn = `${PUBLIC_SITE_URL}/marketplace`;
    const authorized = isTransbankAuthorized(commit);
    const gatewayReference = `transbank:${commit.buyOrder || token}`;
    const status = session.type === 'marketplace_order'
        ? await applyMarketplaceProviderResult({
            orderId: session.recordId,
            result: authorized ? 'completed' : 'failed',
            paidAmount: commit.amount,
            gatewayReference,
        })
        : await recordLegacyMarketplacePayment({
            itemId: session.recordId,
            result: authorized ? 'completed' : 'failed',
            paidAmount: commit.amount,
            gatewayReference,
        });
    const ok = authorized && (status === 'processed' || status === 'idempotent');
    if (authorized && !ok) {
        console.warn(`[payments/transbank/return] Pago de marketplace por revisar (${session.recordId}): ${status}`);
    }
    let itemId = session.type === 'marketplace' ? session.recordId : '';
    if (session.type === 'marketplace_order') {
        const { data: order } = await supabaseAdmin
            .from('marketplace_orders').select('item_id').eq('id', session.recordId).maybeSingle();
        itemId = order?.item_id ? String(order.item_id) : '';
    }
    return redirectTo(marketReturn, { payment: ok ? 'return' : 'failed', ...(itemId ? { itemId } : {}) });
}

export async function GET(req: NextRequest) {
    const limited = await enforceDistributedRateLimit(req, 'payments.transbank.return', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    const token = req.nextUrl.searchParams.get('token_ws');
    const aborted = Boolean(req.nextUrl.searchParams.get('TBK_TOKEN'));
    try {
        return await handleReturn(token, aborted);
    } catch (error) {
        console.error('[payments/transbank/return]', error);
        return redirectTo(fallbackUrl(), { payment: 'failed' });
    }
}

export async function POST(req: NextRequest) {
    const limited = await enforceDistributedRateLimit(req, 'payments.transbank.return', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    const form = await req.formData().catch(() => null);
    const token = typeof form?.get('token_ws') === 'string' ? String(form.get('token_ws')) : req.nextUrl.searchParams.get('token_ws');
    const aborted = Boolean(form?.get('TBK_TOKEN') || req.nextUrl.searchParams.get('TBK_TOKEN'));
    try {
        return await handleReturn(token, aborted);
    } catch (error) {
        console.error('[payments/transbank/return]', error);
        return redirectTo(fallbackUrl(), { payment: 'failed' });
    }
}
