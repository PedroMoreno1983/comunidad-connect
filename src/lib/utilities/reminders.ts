import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { stableNotificationId } from '@/lib/agent-center/utils';
import { formatFinanceDate, todayInChile } from '@/lib/finance/chileDates';
import { sendUtilityDueEmail } from '@/lib/email';
import { currentBillCycle } from './billCycle';
import { UTILITY_SERVICE_LABELS, findUtilityProvider, isPersonalBillService } from './providers';

/** Días antes del vencimiento en que se avisa. 0: el mismo día. */
const NOTICE_DAYS = [3, 0] as const;

export interface UtilityReminderAccount {
    id: string;
    userId: string;
    /** Sin comunidad no hay aviso en la app: se avisa por correo. */
    communityId: string | null;
    email?: string | null;
    name?: string | null;
    service: string;
    provider: string;
    dueDay: number | null;
    billDueDate?: string | null;
    billAmount?: number | null;
    lastPaidBillDueDate?: string | null;
    lastPaidPeriod: string | null;
    lastEmailReminder?: string | null;
}

export interface UtilityReminder {
    account: UtilityReminderAccount;
    dueDate: string;
    days: number;
    amount: number | null;
    providerName: string;
    title: string;
    body: string;
    /** "<vencimiento>:<días>": identifica el aviso para no repetirlo. */
    key: string;
}

/**
 * Qué avisos corresponden hoy. Usa el mismo ciclo que la pantalla: la boleta
 * vigente o, si ya pasó, el día habitual del mes. Una cuenta pagada no recibe
 * aviso.
 */
export function planUtilityReminders(accounts: UtilityReminderAccount[], today: string): UtilityReminder[] {
    return accounts.flatMap(account => {
        const cycle = currentBillCycle(account, today);
        if (!cycle.dueDate || cycle.days === null || cycle.paid) return [];
        if (!(NOTICE_DAYS as readonly number[]).includes(cycle.days)) return [];
        const provider = findUtilityProvider(account.provider);
        const service = isPersonalBillService(account.service) ? UTILITY_SERVICE_LABELS[account.service].toLowerCase() : 'servicio';
        const providerName = provider?.name ?? account.provider;
        return [{
            account, dueDate: cycle.dueDate, days: cycle.days, amount: cycle.amount, providerName,
            title: cycle.days === 0 ? `Hoy vence tu cuenta de ${service}` : `Tu cuenta de ${service} vence en ${cycle.days} días`,
            body: `${providerName} · vence el ${formatFinanceDate(cycle.dueDate)}. Si ya pagaste, márcala como pagada en Cuentas.`,
            key: `${cycle.dueDate}:${cycle.days}`,
        }];
    });
}

/** Avisos en la app para quienes tienen comunidad. El id es estable: correr el cron dos veces no duplica. */
export function buildUtilityReminders(accounts: UtilityReminderAccount[], today: string) {
    return planUtilityReminders(accounts, today).flatMap(reminder => reminder.account.communityId ? [{
        id: stableNotificationId('utility', 'due', reminder.account.id, reminder.dueDate, String(reminder.days)),
        user_id: reminder.account.userId,
        community_id: reminder.account.communityId,
        type: reminder.days === 0 ? 'warning' : 'info',
        category: 'utility_due',
        title: reminder.title,
        body: reminder.body,
        link: '/resident/servicios',
    }] : []);
}

/** Avisos por correo para quienes no tienen comunidad y no se enviaron antes. */
export function buildUtilityEmailReminders(accounts: UtilityReminderAccount[], today: string) {
    return planUtilityReminders(accounts, today)
        .filter(reminder => !reminder.account.communityId && reminder.account.email && reminder.account.lastEmailReminder !== reminder.key);
}

/** Cron diario: avisa en la app (y por push si hay teléfono registrado) o por correo los vencimientos. */
export async function sendUtilityReminders(now = new Date()) {
    const admin = getSupabaseAdmin();
    const today = todayInChile(now);
    const { data, error } = await admin.from('resident_utility_accounts')
        .select('id, user_id, service, provider, due_day, last_paid_period, bill_due_date, bill_amount, last_paid_bill_due_date, last_email_reminder, profiles!inner(community_id, email, full_name)')
        .eq('reminders_enabled', true).or('bill_due_date.not.is.null,due_day.not.is.null');
    if (error) throw error;

    type Profile = { community_id: string | null; email: string | null; full_name: string | null };
    type Row = { id: string; user_id: string; service: string; provider: string; due_day: number | null; last_paid_period: string | null;
        bill_due_date: string | null; bill_amount: number | null; last_paid_bill_due_date: string | null; last_email_reminder: string | null;
        profiles: Profile | Profile[] | null };
    const accounts: UtilityReminderAccount[] = ((data ?? []) as unknown as Row[]).flatMap(row => {
        const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
        if (!profile) return [];
        return [{ id: row.id, userId: row.user_id, communityId: profile.community_id, email: profile.email, name: profile.full_name,
            service: row.service, provider: row.provider, dueDay: row.due_day, lastPaidPeriod: row.last_paid_period,
            billDueDate: row.bill_due_date, billAmount: row.bill_amount, lastPaidBillDueDate: row.last_paid_bill_due_date,
            lastEmailReminder: row.last_email_reminder }];
    });

    const notifications = buildUtilityReminders(accounts, today);
    for (let index = 0; index < notifications.length; index += 500) {
        const { error: insertError } = await admin.from('notifications')
            .upsert(notifications.slice(index, index + 500), { onConflict: 'id', ignoreDuplicates: true });
        if (insertError) throw insertError;
    }

    let emailed = 0;
    for (const reminder of buildUtilityEmailReminders(accounts, today)) {
        const { error: sendError } = await sendUtilityDueEmail({
            to: String(reminder.account.email), name: reminder.account.name ?? '', title: reminder.title,
            providerName: reminder.providerName, dueDate: reminder.dueDate, amount: reminder.amount,
        });
        if (sendError) {
            console.warn('[utility-reminders] correo no enviado', { account: reminder.account.id, error: sendError.message });
            continue;
        }
        await admin.from('resident_utility_accounts').update({ last_email_reminder: reminder.key }).eq('id', reminder.account.id);
        emailed += 1;
    }
    return { today, accounts: accounts.length, notified: notifications.length, emailed };
}
