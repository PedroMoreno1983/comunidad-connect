import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    rpc: vi.fn(),
}));

vi.mock('@/lib/supabase/supabaseAdmin', () => ({ supabaseAdmin: { rpc: mocks.rpc } }));

import {
    contributionFromPaymentMetadata,
    recordOnlineSolidarityContribution,
} from '@/lib/payments/recordOnlineSolidarityContribution';

const BASE = {
    communityId: 'community-1',
    expenseId: 'expense-1',
    reference: 'haulmer:GW-1',
};

describe('aporte solidario cobrado con el gasto común', () => {
    beforeEach(() => {
        mocks.rpc.mockReset();
        mocks.rpc.mockResolvedValue({ data: 'recorded', error: null });
    });

    it('lee el aporte y quién pagó desde payment_metadata', () => {
        expect(contributionFromPaymentMetadata({ contribution_amount: 2000, payer_profile_id: 'p1' }))
            .toEqual({ amount: 2000, payerProfileId: 'p1' });
        expect(contributionFromPaymentMetadata({ contribution_amount: '-5' }))
            .toEqual({ amount: 0, payerProfileId: null });
    });

    it('registra el aporte con la referencia de la pasarela', async () => {
        const outcome = await recordOnlineSolidarityContribution({
            ...BASE,
            metadata: { amount: 102_000, base_amount: 102_000, contribution_amount: 2000, payer_profile_id: 'p1' },
        });
        expect(outcome).toBe('recorded');
        expect(mocks.rpc).toHaveBeenCalledWith('record_online_solidarity_contribution', {
            p_community_id: 'community-1',
            p_expense_id: 'expense-1',
            p_user_id: 'p1',
            p_amount: 2000,
            p_payment_reference: 'haulmer:GW-1',
        });
    });

    it('no llama a la base si no hubo aporte', async () => {
        expect(await recordOnlineSolidarityContribution({ ...BASE, metadata: { contribution_amount: 0 } })).toBe('skipped');
        expect(await recordOnlineSolidarityContribution({ ...BASE, metadata: {} })).toBe('skipped');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('un reintento de la pasarela no lo duplica', async () => {
        mocks.rpc.mockResolvedValue({ data: 'duplicate', error: null });
        expect(await recordOnlineSolidarityContribution({ ...BASE, metadata: { contribution_amount: 1000 } })).toBe('duplicate');
    });

    it('si la base falla no lanza: el pago del gasto común ya quedó imputado', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mocks.rpc.mockResolvedValue({ data: null, error: { message: 'function does not exist' } });
        expect(await recordOnlineSolidarityContribution({ ...BASE, metadata: { contribution_amount: 1000 } })).toBe('failed');
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });
});
