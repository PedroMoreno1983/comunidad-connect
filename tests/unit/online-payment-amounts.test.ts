import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/supabaseAdmin', () => ({ supabaseAdmin: {} }));

import { buildAccountStatement, type LedgerCharge, type LedgerPayment } from '@/lib/finance/ledger';
import { expensePortionOfOnlinePayment } from '@/lib/payments/onlineExpenseAmount';
import {
    computeMarketplaceSplit,
    marketplaceOrderErrorCode,
    marketplaceOrderReference,
    marketplaceOrderSessionId,
} from '@/lib/payments/marketplaceOrders';
import { parseTransbankSession } from '@/lib/payments/transbank';

const cuota: LedgerCharge = {
    id: 'oct', kind: 'gasto_comun', label: 'Gasto común 2026-10', amount: 100_000,
    month: '2026-10', dueDate: '2026-11-05', createdAt: '2026-10-01T00:00:00Z',
};

function pago(id: string, amount: number): LedgerPayment {
    return { id, amount, paidAt: '2026-10-20', method: 'online', reference: id, createdAt: '2026-10-20T00:00:00Z', expenseId: 'oct' };
}

describe('porción de un pago en línea que va a la cuota', () => {
    it('es la deuda cobrada en el link, aunque la cuota sea mayor', () => {
        expect(expensePortionOfOnlinePayment({ amount: 70_000, base_amount: 70_000 }, 70_000)).toBe(70_000);
    });

    it('excluye el cargo por servicio y el aporte adicional', () => {
        const metadata = { amount: 77_000, base_amount: 75_000, contribution_amount: 5_000, service_fee: 2_000 };
        expect(expensePortionOfOnlinePayment(metadata, 77_000)).toBe(70_000);
    });

    it('en links antiguos sin base_amount descuenta lo que no es cuota de lo pagado', () => {
        expect(expensePortionOfOnlinePayment({ service_fee: 1_500 }, 71_500)).toBe(70_000);
    });

    it('nunca acredita más de lo que entró para la cuota', () => {
        expect(expensePortionOfOnlinePayment({ base_amount: 90_000 }, 70_000)).toBe(70_000);
        expect(expensePortionOfOnlinePayment({ base_amount: 70_000 }, 0)).toBe(0);
        expect(expensePortionOfOnlinePayment({ base_amount: 'x', service_fee: 100_000 }, 70_000)).toBe(0);
    });

    it('con el monto correcto el saldo queda en cero; con la cuota entera quedaba un crédito de 30.000', () => {
        const corregido = buildAccountStatement([cuota], [pago('transfer', 30_000), pago('online', 70_000)], '2026-10-21');
        expect(corregido.balance).toBe(0);
        expect(corregido.expenseBalances[0].outstandingAmount).toBe(0);

        const antes = buildAccountStatement([cuota], [pago('transfer', 30_000), pago('online', 100_000)], '2026-10-21');
        expect(antes.balance).toBe(-30_000);
    });

    it('un pago parcial en línea deja la cuota con saldo pendiente', () => {
        const statement = buildAccountStatement([cuota], [pago('online', 70_000)], '2026-10-21');
        expect(statement.expenseBalances[0].outstandingAmount).toBe(30_000);
    });
});

describe('reparto de una venta del marketplace', () => {
    it('separa comisión y liquidación al vendedor sin perder pesos', () => {
        expect(computeMarketplaceSplit(20_000, 500)).toEqual({ commissionAmount: 1_000, sellerPayoutAmount: 19_000 });
        expect(computeMarketplaceSplit(9_999, 333)).toEqual({ commissionAmount: 333, sellerPayoutAmount: 9_666 });
        expect(computeMarketplaceSplit(20_000, 0)).toEqual({ commissionAmount: 0, sellerPayoutAmount: 20_000 });
    });

    it('acota tarifas fuera de rango', () => {
        expect(computeMarketplaceSplit(20_000, -100)).toEqual({ commissionAmount: 0, sellerPayoutAmount: 20_000 });
        expect(computeMarketplaceSplit(20_000, 20_000)).toEqual({ commissionAmount: 20_000, sellerPayoutAmount: 0 });
        expect(computeMarketplaceSplit(20_000, Number.NaN)).toEqual({ commissionAmount: 0, sellerPayoutAmount: 20_000 });
    });
});

describe('referencias de las órdenes del marketplace', () => {
    it('la referencia y la sesión de Transbank apuntan a la orden', () => {
        expect(marketplaceOrderReference('o-1')).toBe('MKTORD_o-1');
        expect(parseTransbankSession(marketplaceOrderSessionId('o-1'))).toEqual({ type: 'marketplace_order', recordId: 'o-1' });
        expect(parseTransbankSession('MARKET:item-1')).toEqual({ type: 'marketplace', recordId: 'item-1' });
        expect(parseTransbankSession('EXP:exp-1')).toEqual({ type: 'expense', recordId: 'exp-1' });
    });

    it('traduce los errores de la base y cierra el flujo si falta la migración', () => {
        expect(marketplaceOrderErrorCode({ message: 'item_reserved' })).toBe('item_reserved');
        expect(marketplaceOrderErrorCode({ message: 'self_purchase', code: 'P0001' })).toBe('self_purchase');
        expect(marketplaceOrderErrorCode({ message: 'Could not find the function', code: 'PGRST202' })).toBe('orders_unavailable');
        expect(marketplaceOrderErrorCode({ message: 'timeout', code: '57014' })).toBeNull();
    });
});

describe('migración de órdenes del marketplace', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261214170000_marketplace_orders.sql'), 'utf8');

    it('permite una sola orden activa por artículo', () => {
        expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS marketplace_orders_one_active_per_item[\s\S]*?\(item_id\)[\s\S]*?WHERE status IN \('pending', 'paid'\)/);
        expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS marketplace_orders_gateway_reference_key/);
    });

    it('bloquea orden y artículo antes de aplicar el resultado de la pasarela', () => {
        const apply = sql.slice(sql.indexOf('FUNCTION public.marketplace_order_apply_provider_result'));
        expect(apply).toContain('FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE');
        expect(apply).toContain('FROM public.marketplace_items WHERE id = v_order.item_id FOR UPDATE');
        expect(apply).toContain("'refund_required'");
    });

    it('guarda comisión y liquidación con un reparto que cuadra', () => {
        expect(sql).toContain('CHECK (commission_amount + seller_payout_amount = amount)');
        expect(sql).toContain("payout_status = 'pending'");
    });

    it('nadie escribe directo y las funciones de servicio no quedan expuestas', () => {
        expect(sql).toContain('ALTER TABLE public.marketplace_orders ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE ON public.marketplace_orders FROM authenticated');
        for (const fn of ['marketplace_order_open', 'marketplace_order_register_checkout', 'marketplace_order_apply_provider_result', 'marketplace_order_record_legacy_payment']) {
            expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated`));
            expect(sql).not.toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO authenticated`));
        }
        expect(sql).not.toMatch(/GRANT\s+ALL/i);
    });
});

describe('un intento de pago nuevo no borra el libro de la cuota', () => {
    it('conserva el saldo histórico y la marca de conciliación', async () => {
        const { ledgerMetadataToKeep } = await import('@/lib/payments/onlineExpenseAmount');
        expect(ledgerMetadataToKeep({
            ledger_reconciled: true, legacy_settled_amount: 40_000, payment_token: 'viejo', amount: 60_000,
        })).toEqual({ ledger_reconciled: true, legacy_settled_amount: 40_000 });
        expect(ledgerMetadataToKeep(null)).toEqual({});
        expect(ledgerMetadataToKeep([1, 2])).toEqual({});
    });
});
