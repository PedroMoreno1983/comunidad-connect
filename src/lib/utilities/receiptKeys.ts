import { isBillDate, isBillPeriod } from './personalBill';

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
