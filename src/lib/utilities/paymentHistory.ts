import { todayInChile } from '@/lib/finance/chileDates';
import type { ResidentUtilityAccount, UtilityPaymentRecord } from '@/lib/types';
import { isBillDate, isBillPeriod } from './personalBill';
import { findUtilityProvider } from './providers';

type HistoryAccount = Pick<ResidentUtilityAccount, 'id' | 'service' | 'provider' | 'alias' | 'paymentHistory'>;

export function buildUtilityPaymentHistory(accounts: HistoryAccount[], filter?: { accountId?: string; period?: string }) {
    const byPeriod = new Map<string, Array<{
        accountId: string; accountName: string; service: HistoryAccount['service']; amount: number | null;
        recordedOn: string | null; recordedAt: string;
    }>>();
    const options = accounts.map((account, index) => {
        const providerName = findUtilityProvider(account.provider)?.name ?? 'Cuenta de servicio';
        const hasNamesake = accounts.some(other => other.id !== account.id && other.provider === account.provider && other.alias === account.alias);
        const accountName = [providerName, account.alias, hasNamesake && `Cuenta ${index + 1}`].filter(Boolean).join(' · ');
        return { id: account.id, accountName };
    });
    const periods = new Set<string>();

    for (const [index, account] of accounts.entries()) {
        const unique = new Map<string, UtilityPaymentRecord>();
        for (const record of account.paymentHistory ?? []) {
            if (!isBillPeriod(record.period)) continue;
            const previous = unique.get(record.period);
            if (!previous || sortTime(record.paidAt) > sortTime(previous.paidAt)) unique.set(record.period, record);
        }
        for (const record of unique.values()) {
            periods.add(record.period);
            if ((filter?.accountId && filter.accountId !== account.id) || (filter?.period && filter.period !== record.period)) continue;
            const amount = typeof record.amount === 'number' && Number.isInteger(record.amount) && record.amount >= 0 && record.amount <= 2_147_483_647
                ? record.amount : null;
            const records = byPeriod.get(record.period) ?? [];
            records.push({
                accountId: account.id, accountName: options[index].accountName, service: account.service, amount,
                recordedOn: recordedDate(record.paidAt), recordedAt: record.paidAt,
            });
            byPeriod.set(record.period, records);
        }
    }

    const months = [...byPeriod.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([period, records]) => {
        const amounts = records.flatMap(record => record.amount === null ? [] : [record.amount]);
        return {
            period,
            recordedTotal: amounts.length ? amounts.reduce((sum, amount) => sum + amount, 0) : null,
            missingAmounts: records.length - amounts.length,
            records: records.sort((a, b) => a.accountName.localeCompare(b.accountName, 'es-CL')),
        };
    });
    return { months, options, periods: [...periods].sort((a, b) => b.localeCompare(a)) };
}

function sortTime(value: string) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? time : -Infinity;
}

function recordedDate(value: string): string | null {
    if (value.length === 10 && isBillDate(value)) return value;
    // Una marca de tiempo es la fecha de registro en Chile, no la fecha real del pago.
    if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !isBillDate(value.slice(0, 10)) || !/(?:[zZ]|[+-]\d{2}:\d{2})$/.test(value)) return null;
    const time = sortTime(value);
    return Number.isFinite(time) ? todayInChile(new Date(time)) : null;
}
