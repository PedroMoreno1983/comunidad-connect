import { isBillDate, isBillPeriod } from './personalBill';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { ResidentUtilityAccount, ResidentUtilityAccountInput, UtilityPaymentRecord } from '@/lib/types';
import { findUtilityProvider, isPersonalBillService, normalizeCustomerNumber } from './providers';

/**
 * Cuentas personales de luz, agua y gas del residente. Son privadas: cada
 * consulta filtra por el dueño, y la tabla no tiene política de lectura para la
 * administración. Ninguna función de aquí recibe un community_id a propósito.
 */

export class UtilityAccountError extends Error {
    constructor(message: string, public status = 400) { super(message); }
}

const MAX_ACCOUNTS = 12;
const MAX_HISTORY = 12;
const COLUMNS = 'id, service, provider, customer_number, alias, due_day, reminders_enabled, last_paid_period, bill_due_date, bill_amount, bill_period, last_paid_bill_due_date, paid_history';

type Row = {
    id: string; service: string; provider: string; customer_number: string; alias: string | null;
    due_day: number | null; reminders_enabled: boolean; last_paid_period: string | null;
    bill_due_date: string | null; bill_amount: number | null; bill_period: string | null; last_paid_bill_due_date: string | null;
    paid_history: unknown;
};

export type ResidentAccountUpdate = Partial<ResidentUtilityAccountInput> & { paidPeriod?: string | null; paidBillDueDate?: string | null };

function readHistory(value: unknown): UtilityPaymentRecord[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap(item => {
        if (!item || typeof item !== 'object') return [];
        const record = item as Record<string, unknown>;
        if (typeof record.period !== 'string' || typeof record.paidAt !== 'string') return [];
        return [{
            period: record.period,
            dueDate: typeof record.dueDate === 'string' ? record.dueDate : null,
            amount: typeof record.amount === 'number' ? record.amount : null,
            paidAt: record.paidAt,
        }];
    });
}

function mapRow(row: Row): ResidentUtilityAccount {
    return {
        id: row.id,
        service: isPersonalBillService(row.service) ? row.service : 'electricity',
        provider: row.provider,
        customerNumber: row.customer_number,
        alias: row.alias || '',
        dueDay: row.due_day,
        remindersEnabled: row.reminders_enabled,
        lastPaidPeriod: row.last_paid_period,
        billDueDate: row.bill_due_date,
        billAmount: row.bill_amount,
        billPeriod: row.bill_period,
        lastPaidBillDueDate: row.last_paid_bill_due_date,
        paymentHistory: readHistory(row.paid_history),
    };
}

function parseDueDay(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const day = Number(value);
    if (!Number.isInteger(day) || day < 1 || day > 31) throw new UtilityAccountError('El día de vencimiento va del 1 al 31.');
    return day;
}

function parseBillDate(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (!isBillDate(value)) throw new UtilityAccountError('La fecha de vencimiento no es válida.');
    return value;
}

function parseBillPeriod(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (!isBillPeriod(value)) throw new UtilityAccountError('El período de la boleta no es válido.');
    return value;
}

function parseBillAmount(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 2_147_483_647) {
        throw new UtilityAccountError('Ingresa un monto válido en pesos.');
    }
    return value;
}

/** Día del mes de una boleta: sirve de día habitual cuando la persona no puso uno. */
function dayOf(date: string | null): number | null {
    return date ? Number(date.slice(8, 10)) : null;
}

export function validateAccountInput(input: Partial<ResidentUtilityAccountInput>) {
    const provider = findUtilityProvider(String(input.provider || ''));
    if (!provider) throw new UtilityAccountError('Elige la empresa de la lista.');
    if (input.service !== undefined && input.service !== provider.service) {
        throw new UtilityAccountError(`${provider.name} no corresponde a ese servicio.`);
    }
    const customerNumber = normalizeCustomerNumber(input.customerNumber);
    if (!customerNumber) throw new UtilityAccountError(`Escribe tu ${provider.customerNumberLabel.toLowerCase()}.`);
    return {
        service: provider.service,
        provider: provider.id,
        customer_number: customerNumber,
        alias: String(input.alias || '').trim().slice(0, 60),
        due_day: parseDueDay(input.dueDay),
        reminders_enabled: input.remindersEnabled !== false,
    };
}

/**
 * Historial tras marcar o desmarcar un pago. Marcar agrega el pago al inicio
 * (sin duplicar el mismo mes); deshacer quita el de ese mes.
 */
export function nextPaymentHistory(
    history: UtilityPaymentRecord[],
    change: { period: string; paid: boolean; dueDate: string | null; amount: number | null },
    now = new Date(),
): UtilityPaymentRecord[] {
    const rest = history.filter(item => item.period !== change.period);
    if (!change.paid) return rest;
    return [{ period: change.period, dueDate: change.dueDate, amount: change.amount, paidAt: now.toISOString() }, ...rest].slice(0, MAX_HISTORY);
}

export async function listResidentAccounts(userId: string): Promise<ResidentUtilityAccount[]> {
    const { data, error } = await getSupabaseAdmin().from('resident_utility_accounts').select(COLUMNS)
        .eq('user_id', userId).order('service').order('created_at');
    if (error) throw error;
    return (data as Row[] | null ?? []).map(mapRow);
}

export async function createResidentAccount(userId: string, input: Partial<ResidentUtilityAccountInput>) {
    const values = validateAccountInput(input);
    const billDueDate = parseBillDate(input.billDueDate);
    const admin = getSupabaseAdmin();
    const { count, error: countError } = await admin.from('resident_utility_accounts')
        .select('id', { count: 'exact', head: true }).eq('user_id', userId);
    if (countError) throw countError;
    if ((count ?? 0) >= MAX_ACCOUNTS) throw new UtilityAccountError(`Puedes registrar hasta ${MAX_ACCOUNTS} cuentas.`);
    const { data, error } = await admin.from('resident_utility_accounts')
        .insert({ ...values, user_id: userId, due_day: values.due_day ?? dayOf(billDueDate),
            bill_due_date: billDueDate, bill_amount: parseBillAmount(input.billAmount), bill_period: parseBillPeriod(input.billPeriod),
        }).select(COLUMNS).single();
    if (error) {
        if (error.code === '23505') throw new UtilityAccountError('Esa cuenta ya está registrada. Abre la cuenta existente para cargar una nueva boleta.', 409);
        throw error;
    }
    return mapRow(data as Row);
}

export async function updateResidentAccount(userId: string, id: string, input: ResidentAccountUpdate) {
    const admin = getSupabaseAdmin();
    const { data: current, error: readError } = await admin.from('resident_utility_accounts')
        .select(COLUMNS).eq('id', id).eq('user_id', userId).maybeSingle();
    if (readError) throw readError;
    if (!current) throw new UtilityAccountError('No encontramos esa cuenta.', 404);
    const row = current as Row;

    const changes: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.provider !== undefined || input.customerNumber !== undefined) {
        // Edición completa: lo que no viene se conserva, incluido el aviso.
        Object.assign(changes, validateAccountInput({
            provider: row.provider, customerNumber: row.customer_number, alias: row.alias ?? '',
            dueDay: row.due_day, remindersEnabled: row.reminders_enabled, ...input,
        }));
    } else {
        if (input.alias !== undefined) changes.alias = String(input.alias).trim().slice(0, 60);
        if (input.dueDay !== undefined) changes.due_day = parseDueDay(input.dueDay);
        if (input.remindersEnabled !== undefined) changes.reminders_enabled = Boolean(input.remindersEnabled);
    }
    if (input.billDueDate !== undefined) {
        const billDueDate = parseBillDate(input.billDueDate);
        changes.bill_due_date = billDueDate;
        const dueDay = 'due_day' in changes ? changes.due_day : row.due_day;
        if (dueDay == null) changes.due_day = dayOf(billDueDate);
    }
    if (input.billAmount !== undefined) changes.bill_amount = parseBillAmount(input.billAmount);
    if (input.billPeriod !== undefined) changes.bill_period = parseBillPeriod(input.billPeriod);

    let history = readHistory(row.paid_history);
    if (input.paidBillDueDate !== undefined) {
        const paidBillDueDate = parseBillDate(input.paidBillDueDate);
        const target = paidBillDueDate ?? row.last_paid_bill_due_date;
        changes.last_paid_bill_due_date = paidBillDueDate;
        if (target) {
            history = nextPaymentHistory(history, { period: (row.bill_due_date === target && row.bill_period) || target.slice(0, 7), paid: Boolean(paidBillDueDate),
                dueDate: target, amount: row.bill_due_date === target ? row.bill_amount : null });
        }
    }
    if (input.paidPeriod !== undefined) {
        if (input.paidPeriod !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.paidPeriod)) throw new UtilityAccountError('Mes no válido.');
        const target = input.paidPeriod ?? row.last_paid_period;
        changes.last_paid_period = input.paidPeriod;
        if (target) history = nextPaymentHistory(history, {
            period: target, paid: input.paidPeriod !== null, dueDate: null,
            amount: !row.bill_due_date && row.bill_period === target ? row.bill_amount : null,
        });
    }
    if (input.paidBillDueDate !== undefined || input.paidPeriod !== undefined) changes.paid_history = history;

    const { data, error } = await admin.from('resident_utility_accounts')
        .update(changes).eq('id', id).eq('user_id', userId).select(COLUMNS).maybeSingle();
    if (error) {
        if (error.code === '23505') throw new UtilityAccountError('Esa cuenta ya está registrada. Abre la cuenta existente para cargar una nueva boleta.', 409);
        throw error;
    }
    if (!data) throw new UtilityAccountError('No encontramos esa cuenta.', 404);
    return mapRow(data as Row);
}

export async function deleteResidentAccount(userId: string, id: string) {
    const { data, error } = await getSupabaseAdmin().from('resident_utility_accounts')
        .delete().eq('id', id).eq('user_id', userId).select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new UtilityAccountError('No encontramos esa cuenta.', 404);
}
