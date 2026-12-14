import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Webhook de Haulmer: lo que se acredita a la cuota y cómo se concilian las
 * compras del marketplace. La base se reemplaza por un doble en memoria.
 */
const state = vi.hoisted(() => ({
    expense: null as Record<string, unknown> | null,
    updates: [] as { table: string; payload: Record<string, unknown> }[],
    rpcs: [] as { name: string; args: Record<string, unknown> }[],
    rpcResult: 'processed' as string,
    recorded: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase/supabaseAdmin', () => {
    const from = (table: string) => {
        const query = {
            select: () => query,
            eq: () => query,
            maybeSingle: async () => ({ data: table === 'expenses' ? state.expense : null, error: null }),
            update: (payload: Record<string, unknown>) => {
                state.updates.push({ table, payload });
                return { eq: async () => ({ error: null }) };
            },
        };
        return query;
    };
    return {
        supabaseAdmin: {
            from,
            rpc: async (name: string, args: Record<string, unknown>) => {
                state.rpcs.push({ name, args });
                return { data: state.rpcResult, error: null };
            },
        },
    };
});
vi.mock('@/lib/security/rateLimit', () => ({ enforceDistributedRateLimit: async () => null }));
vi.mock('@/lib/payments/recordOnlineExpensePayment', () => ({
    recordOnlineExpensePayment: async (input: Record<string, unknown>) => {
        state.recorded.push(input);
        return 'recorded';
    },
}));
vi.mock('@/lib/finance/collectionService', () => ({ reconcileUnitStatuses: async () => undefined }));
vi.mock('@/lib/parkingPayouts/reconcileCredits', () => ({ reconcileParkingPayoutCredits: async () => undefined }));

import { POST } from '@/app/api/webhooks/haulmer/route';
import { signHaulmerParams } from '@/lib/services/haulmer';

const SECRET = 'secreto-de-prueba';

function callback(params: Record<string, string>) {
    const signed = { ...params, x_signature: signHaulmerParams(params, SECRET) };
    return new Request('https://conviveconnect.com/api/webhooks/haulmer', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(signed).toString(),
    });
}

function expense(metadata: Record<string, unknown>, status = 'pending') {
    return {
        id: 'exp-1',
        status,
        amount: 100_000,
        unit_id: 'unit-1',
        community_id: 'community-1',
        payment_metadata: { status: 'pending', ...metadata },
    };
}

beforeEach(() => {
    process.env.HAULMER_SECRET_KEY = SECRET;
    delete process.env.HAULMER_ACCOUNT_ID;
    state.expense = null;
    state.updates = [];
    state.rpcs = [];
    state.rpcResult = 'processed';
    state.recorded = [];
});

describe('pago con tarjeta de gastos comunes', () => {
    it('acredita lo que se pagó y no la cuota entera cuando la unidad ya había abonado', async () => {
        // Cuota de 100.000 con 30.000 ya pagados: el link cobra los 70.000 restantes.
        state.expense = expense({ amount: 70_000, base_amount: 70_000, contribution_amount: 0, service_fee: 0 });

        const response = await POST(callback({
            x_reference: 'EXP_exp-1', x_result: 'completed', x_amount: '70000', x_gateway_reference: 'g-1',
        }));

        expect(response.status).toBe(200);
        expect(state.recorded).toHaveLength(1);
        expect(state.recorded[0]).toMatchObject({ amount: 70_000, expenseId: 'exp-1', reference: 'haulmer:g-1' });
    });

    it('no marca la cuota como pagada por su cuenta: lo decide la conciliación del libro', async () => {
        state.expense = expense({ amount: 70_000, base_amount: 70_000 });

        await POST(callback({ x_reference: 'EXP_exp-1', x_result: 'completed', x_amount: '70000', x_gateway_reference: 'g-1' }));

        const expenseUpdates = state.updates.filter(update => update.table === 'expenses');
        expect(expenseUpdates.length).toBeGreaterThan(0);
        for (const update of expenseUpdates) {
            expect(update.payload).not.toHaveProperty('status');
            expect(update.payload).not.toHaveProperty('paid_at');
        }
    });

    it('excluye el cargo por servicio y el aporte adicional de lo que se acredita a la cuota', async () => {
        state.expense = expense({
            amount: 77_000, base_amount: 75_000, contribution_amount: 5_000, service_fee: 2_000,
        });

        await POST(callback({ x_reference: 'EXP_exp-1', x_result: 'completed', x_amount: '77000', x_gateway_reference: 'g-2' }));

        expect(state.recorded[0]).toMatchObject({ amount: 70_000 });
    });

    it('no acredita nada si el monto pagado no coincide con el del link', async () => {
        state.expense = expense({ amount: 70_000, base_amount: 70_000 });

        const response = await POST(callback({ x_reference: 'EXP_exp-1', x_result: 'completed', x_amount: '100000', x_gateway_reference: 'g-3' }));

        expect((await response.json()).status).toBe('amount_mismatch');
        expect(state.recorded).toHaveLength(0);
    });

    it('un reintento sobre una cuota ya saldada vuelve a pasar por la referencia (idempotente en la base)', async () => {
        state.expense = expense({ amount: 70_000, base_amount: 70_000 }, 'paid');

        const response = await POST(callback({ x_reference: 'EXP_exp-1', x_result: 'completed', x_amount: '70000', x_gateway_reference: 'g-1' }));

        expect((await response.json()).status).toBe('idempotent');
        expect(state.recorded[0]).toMatchObject({ amount: 70_000, reference: 'haulmer:g-1' });
    });
});

describe('pago con tarjeta del marketplace', () => {
    it('aplica el resultado a la orden de compra, no al artículo', async () => {
        const response = await POST(callback({
            x_reference: 'MKTORD_order-1', x_result: 'completed', x_amount: '20000', x_gateway_reference: 'g-9',
        }));

        expect((await response.json()).status).toBe('processed');
        expect(state.rpcs).toEqual([{
            name: 'marketplace_order_apply_provider_result',
            args: { p_order_id: 'order-1', p_result: 'completed', p_paid_amount: 20_000, p_gateway_reference: 'haulmer:g-9' },
        }]);
        expect(state.updates.filter(update => update.table === 'marketplace_items')).toHaveLength(0);
    });

    it('informa cuando el cobro quedó por reembolsar', async () => {
        state.rpcResult = 'paid_after_unavailable';

        const response = await POST(callback({
            x_reference: 'MKTORD_order-2', x_result: 'completed', x_amount: '20000', x_gateway_reference: 'g-10',
        }));

        expect((await response.json()).status).toBe('paid_after_unavailable');
    });

    it('anota como orden los cobros con la referencia antigua del artículo', async () => {
        await POST(callback({ x_reference: 'MARKET_item-1', x_result: 'completed', x_amount: '20000' }));

        expect(state.rpcs).toEqual([{
            name: 'marketplace_order_record_legacy_payment',
            args: { p_item_id: 'item-1', p_result: 'completed', p_paid_amount: 20_000, p_gateway_reference: 'haulmer:MARKET_item-1' },
        }]);
    });

    it('rechaza callbacks sin firma válida', async () => {
        const request = new Request('https://conviveconnect.com/api/webhooks/haulmer', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ x_reference: 'MKTORD_order-1', x_result: 'completed', x_amount: '1', x_signature: 'x' }).toString(),
        });

        expect((await POST(request)).status).toBe(401);
        expect(state.rpcs).toHaveLength(0);
    });
});
