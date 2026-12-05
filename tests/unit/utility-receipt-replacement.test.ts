import { describe, expect, it } from 'vitest';
import { paymentRecordReplacedBy } from '@/lib/utilities/receiptKeys';

const ID = '11111111-2222-4333-8444-555555555555';
const record = { period: '2026-11', dueDate: '2026-11-20', amount: 18_000, paidAt: '2026-11-18T12:00:00.000Z' };

describe('paymentRecordReplacedBy', () => {
    it('finds the month a corrected bill would overwrite', () => {
        const account = { id: ID, billDueDate: '2026-11-25', billPeriod: '2026-11', paymentHistory: [record] };
        expect(paymentRecordReplacedBy(account, { source: 'bill', dueDate: '2026-11-25', period: '2026-11', paid: false }))
            .toEqual({ accountId: ID, period: '2026-11', recordedAt: record.paidAt });
    });

    it('uses the due date month when the bill has no period, like the server', () => {
        const account = { id: ID, billDueDate: '2026-11-25', billPeriod: null, paymentHistory: [record] };
        expect(paymentRecordReplacedBy(account, { source: 'bill', dueDate: '2026-11-25', period: '2026-11', paid: false })?.period).toBe('2026-11');
    });

    it('uses the cycle month for payments without a bill', () => {
        const account = { id: ID, billDueDate: null, billPeriod: null, paymentHistory: [record] };
        expect(paymentRecordReplacedBy(account, { source: 'day', dueDate: '2026-11-10', period: '2026-11', paid: false })?.recordedAt).toBe(record.paidAt);
    });

    it('returns null for a new month or an already paid cycle', () => {
        const account = { id: ID, billDueDate: '2026-12-20', billPeriod: '2026-12', paymentHistory: [record] };
        expect(paymentRecordReplacedBy(account, { source: 'bill', dueDate: '2026-12-20', period: '2026-12', paid: false })).toBeNull();
        expect(paymentRecordReplacedBy(account, { source: 'day', dueDate: '2026-11-10', period: '2026-11', paid: true })).toBeNull();
        expect(paymentRecordReplacedBy({ ...account, paymentHistory: undefined }, { source: 'day', dueDate: null, period: '2026-11', paid: false })).toBeNull();
    });
});
