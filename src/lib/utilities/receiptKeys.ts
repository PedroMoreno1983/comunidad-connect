import { isBillDate, isBillPeriod } from './personalBill';
import type { ResidentUtilityAccount } from '@/lib/types';
import type { BillCycle } from './billCycle';

export const UTILITY_RECEIPT_LIMIT = 1_572_864;
export const UTILITY_RECEIPT_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

export interface UtilityReceiptKey {
    accountId: string;
    period: string;
    recordedAt: string;
}

export function supportsUtilityReceipt(recordedAt: string) {
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(recordedAt)
        && isBillDate(recordedAt.slice(0, 10)) && Number.isFinite(Date.parse(recordedAt));
}

export function parseUtilityReceiptKey(parameters: URLSearchParams): UtilityReceiptKey | null {
    const accountId = parameters.get('accountId') ?? '';
    const period = parameters.get('period') ?? '';
    const recordedAt = parameters.get('recordedAt') ?? '';
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(accountId) || !isBillPeriod(period)
        || !supportsUtilityReceipt(recordedAt)) return null;
    return { accountId, period, recordedAt };
}

export function utilityReceiptKey(key: UtilityReceiptKey) {
    return [key.accountId, key.period, key.recordedAt].join('|');
}

/**
 * Registro del historial que reemplazaría "Registrar pago" en este ciclo.
 * El servidor guarda un solo pago por mes: si ya hay uno para ese mes, el
 * nuevo lo reemplaza y el comprobante del anterior se borra (trigger
 * prune_resident_utility_receipts). Mismo cálculo de mes que nextPaymentHistory.
 */
export function paymentRecordReplacedBy(
    account: Pick<ResidentUtilityAccount, 'id' | 'billDueDate' | 'billPeriod' | 'paymentHistory'>,
    cycle: Pick<BillCycle, 'source' | 'dueDate' | 'period' | 'paid'>,
): UtilityReceiptKey | null {
    if (cycle.paid) return null;
    const period = cycle.source === 'bill' && cycle.dueDate
        ? (account.billDueDate === cycle.dueDate && account.billPeriod) || cycle.dueDate.slice(0, 7)
        : cycle.period;
    const record = period ? account.paymentHistory?.find(item => item.period === period) : undefined;
    return record ? { accountId: account.id, period: record.period, recordedAt: record.paidAt } : null;
}
