import { daysBetween, nextDueDate } from './providers';

/**
 * Vencimiento vigente de una cuenta personal. Lo usan la pantalla Cuentas y el
 * cron de avisos, para que los dos digan lo mismo.
 *
 * Una boleta impaga sigue visible hasta que se reemplace o se registre el pago.
 */

export interface BillCycleAccount {
    dueDay: number | null;
    lastPaidPeriod: string | null;
    billDueDate?: string | null;
    billAmount?: number | null;
    billPeriod?: string | null;
    lastPaidBillDueDate?: string | null;
}

export type BillCycleState = 'paid' | 'overdue' | 'today' | 'soon' | 'upcoming' | 'undated';

export interface BillCycle {
    /** 'bill': la boleta cargada. 'day': el día habitual del mes. 'none': sin fecha. */
    source: 'bill' | 'day' | 'none';
    dueDate: string | null;
    days: number | null;
    paid: boolean;
    /** Mes (AAAA-MM) para registrar un pago sin fecha exacta. */
    period: string | null;
    /** Monto del ciclo vigente: solo existe cuando hay boleta vigente. */
    amount: number | null;
    /** Monto de la última boleta cargada, como referencia cuando ya no está vigente. */
    lastAmount: number | null;
    state: BillCycleState;
}

/** Días antes del vencimiento que cuentan como "por vencer". */
export const SOON_DAYS = 3;

function stateOf(paid: boolean, days: number | null): BillCycleState {
    if (paid) return 'paid';
    if (days === null) return 'undated';
    if (days < 0) return 'overdue';
    if (days === 0) return 'today';
    return days <= SOON_DAYS ? 'soon' : 'upcoming';
}

export function currentBillCycle(account: BillCycleAccount, today: string): BillCycle {
    const lastAmount = account.billAmount ?? null;
    if (account.billDueDate) {
        const days = daysBetween(today, account.billDueDate);
        const paid = account.lastPaidBillDueDate === account.billDueDate;
        if (!paid || days >= 0) {
            return { source: 'bill', dueDate: account.billDueDate, days, paid, period: account.billDueDate.slice(0, 7),
                amount: lastAmount, lastAmount, state: stateOf(paid, days) };
        }
    }
    // No asignes un vencimiento habitual a una boleta con fecha desconocida.
    if (!account.billDueDate && (lastAmount !== null || account.billPeriod)) {
        const period = account.billPeriod || null;
        const paid = period !== null && account.lastPaidPeriod === period;
        return { source: 'bill', dueDate: null, days: null, paid, period, amount: lastAmount, lastAmount, state: stateOf(paid, null) };
    }
    const day = account.dueDay ?? (account.billDueDate ? Number(account.billDueDate.slice(8, 10)) : null);
    if (!day) {
        const paid = account.lastPaidPeriod === today.slice(0, 7);
        return { source: 'none', dueDate: null, days: null, paid, period: today.slice(0, 7), amount: null, lastAmount, state: stateOf(paid, null) };
    }
    const dueDate = nextDueDate(day, today);
    const period = dueDate.slice(0, 7);
    const days = daysBetween(today, dueDate);
    const paid = account.lastPaidPeriod === period;
    return { source: 'day', dueDate, days, paid, period, amount: null, lastAmount, state: stateOf(paid, days) };
}

/** Orden de la lista: lo que urge primero, lo pagado al final. */
const STATE_ORDER: Record<BillCycleState, number> = { overdue: 0, today: 1, soon: 2, upcoming: 3, undated: 4, paid: 5 };

export function compareBillCycles(a: BillCycle, b: BillCycle): number {
    return STATE_ORDER[a.state] - STATE_ORDER[b.state] || (a.days ?? 999) - (b.days ?? 999);
}

/** Solo las boletas registradas contribuyen al monto pendiente. */
export function summarizeBillCycles<T extends { cycle: BillCycle }>(rows: readonly T[]) {
    const pending = rows.filter(({ cycle }) => !cycle.paid && cycle.source === 'bill');
    return {
        pending: pending.length,
        total: pending.reduce((sum, { cycle }) => sum + (cycle.amount ?? 0), 0),
        withoutAmount: pending.filter(({ cycle }) => cycle.amount === null).length,
        undated: pending.filter(({ cycle }) => cycle.dueDate === null).length,
        overdue: pending.filter(({ cycle }) => cycle.state === 'overdue').length,
        next: rows.find(({ cycle }) => !cycle.paid && cycle.dueDate && cycle.state !== 'overdue'),
    };
}
