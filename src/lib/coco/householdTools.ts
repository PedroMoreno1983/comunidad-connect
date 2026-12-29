import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { chileTodayISO } from '@/lib/agent-center/chileDate';
import { BOAT_KINDS, BoatError, createBoat, listBoats } from '@/lib/community/boats';
import { InboxError, listInbox, registerInboundBill } from '@/lib/finance/billsInbox';
import { PersonalTechnicianError, bookablePersonalTechnicianIds, listPersonalTechnicianJobs, personalTechnicianDecision, requestPersonalTechnician } from '@/lib/services/personalTechnicianJobs';
import { currentBillCycle } from '@/lib/utilities/billCycle';
import { UTILITY_PROVIDERS, UTILITY_SERVICE_LABELS, isPersonalBillService, matchPersonalProvider } from '@/lib/utilities/providers';
import { UtilityAccountError, createResidentAccount, listResidentAccounts, updateResidentAccount, type ResidentAccountUpdate } from '@/lib/utilities/residentAccounts';
import type { CommunityBoatInput, ResidentUtilityAccount } from '@/lib/types';

/**
 * Cuentas personales de luz, agua y gas; boletas que llegaron por correo a la
 * comunidad; embarcaciones; y técnicos para cuentas personales.
 *
 * Todo pasa por las mismas funciones que usan las rutas (ahí viven las
 * validaciones y los permisos). Quien actúa es el perfil autenticado: el modelo
 * nunca elige a nombre de quién.
 */

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const given = (value: unknown) => value !== undefined && value !== null && value !== '';
const pesos = (value: number) => `$${value.toLocaleString('es-CL')}`;

/** Los errores con mensaje para la persona pasan tal cual; el resto queda en el log. */
async function guarded(label: string, run: () => Promise<unknown>) {
    try {
        return await run();
    } catch (error) {
        if (error instanceof UtilityAccountError || error instanceof InboxError || error instanceof BoatError || error instanceof PersonalTechnicianError) {
            return { error: error.message };
        }
        console.error(`[CoCo ${label}]`, error);
        return { error: 'No se pudo completar. Intenta de nuevo en unos minutos.' };
    }
}

// ── Cuentas personales de luz, agua, gas y otras ─────────────────────────────

const providerName = (id: string) => UTILITY_PROVIDERS.find(provider => provider.id === id)?.name ?? id;
const accountName = (account: ResidentUtilityAccount) => account.alias || `${UTILITY_SERVICE_LABELS[account.service]} ${providerName(account.provider)}`;

function describeAccount(account: ResidentUtilityAccount) {
    const cycle = currentBillCycle(account, chileTodayISO());
    return {
        account_id: account.id, nombre: accountName(account), servicio: UTILITY_SERVICE_LABELS[account.service], empresa: providerName(account.provider),
        // El número completo no hace falta para conversar.
        n_cliente: `…${account.customerNumber.slice(-4)}`,
        estado: { paid: 'pagada', overdue: 'vencida', today: 'vence hoy', soon: 'por vencer', upcoming: 'al día, sin vencer', undated: 'sin fecha' }[cycle.state],
        vence: cycle.dueDate, monto: cycle.amount, periodo: cycle.period, avisos: account.remindersEnabled,
    };
}

export function listMyUtilityAccounts(userId: string) {
    return guarded('cuentas', async () => {
        const accounts = await listResidentAccounts(userId);
        return { cuentas: accounts.map(describeAccount), nota: accounts.length ? undefined : 'No tienes cuentas registradas.' };
    });
}

function resolveProvider(company: string, service: string) {
    const direct = UTILITY_PROVIDERS.find(provider => provider.id === company.toLowerCase()) ?? matchPersonalProvider(company);
    if (direct && (!service || direct.service === service)) return direct;
    // "VTR" o "Movistar" tienen un portal por servicio: el servicio desempata.
    const name = company.toLowerCase();
    const candidates = UTILITY_PROVIDERS.filter(provider => (!service || provider.service === service) && name.length > 2 && provider.name.toLowerCase().includes(name));
    return candidates.length === 1 ? candidates[0] : undefined;
}

export function registerUtilityAccount(userId: string, input: Record<string, unknown>) {
    return guarded('cuentas', async () => {
        const service = text(input.service, 20);
        if (!isPersonalBillService(service)) return { error: 'Dime si es luz, agua, gas, internet, TAG o celular.' };
        const provider = resolveProvider(text(input.company, 60), service);
        if (!provider) {
            return { error: 'No reconocí la empresa. Pregunta cuál es y usa un nombre de la lista.', empresas: UTILITY_PROVIDERS.filter(item => item.service === service).map(item => item.name) };
        }
        const account = await createResidentAccount(userId, {
            service, provider: provider.id, customerNumber: text(input.customer_number, 60), alias: text(input.alias, 60),
            dueDay: given(input.due_day) ? Number(input.due_day) : null,
            billDueDate: text(input.bill_due_date, 10) || null, billAmount: given(input.bill_amount) ? Number(input.bill_amount) : null,
        });
        return { success: true, cuenta: describeAccount(account), message: `Registré ${accountName(account)} en [Cuentas](/resident/servicios). Solo tú la ves.` };
    });
}

export function updateUtilityAccount(userId: string, input: Record<string, unknown>) {
    return guarded('cuentas', async () => {
        const id = text(input.account_id, 36);
        const account = (await listResidentAccounts(userId)).find(item => item.id === id);
        if (!account) return { error: 'No encontré esa cuenta. Usa el account_id que devuelve list_my_utility_accounts.' };

        const changes: ResidentAccountUpdate = {};
        if (typeof input.paid === 'boolean') {
            // Mismo criterio que la pantalla: con boleta fechada se marca esa boleta; si no, el mes.
            const cycle = currentBillCycle(account, chileTodayISO());
            if (input.paid === cycle.paid) return { error: input.paid ? 'Esa cuenta ya figura pagada.' : 'Esa cuenta no figura pagada.' };
            if (cycle.source === 'bill' && cycle.dueDate) changes.paidBillDueDate = input.paid ? cycle.dueDate : null;
            else if (cycle.period) changes.paidPeriod = input.paid ? cycle.period : null;
            else return { error: 'Esa boleta no tiene fecha ni mes. Pide la fecha de vencimiento y guárdala antes de marcarla pagada.' };
        }
        if (given(input.bill_due_date)) changes.billDueDate = text(input.bill_due_date, 10);
        if (given(input.bill_amount)) changes.billAmount = Number(input.bill_amount);
        if (given(input.due_day)) changes.dueDay = Number(input.due_day);
        if (given(input.alias)) changes.alias = text(input.alias, 60);
        if (typeof input.reminders_enabled === 'boolean') changes.remindersEnabled = input.reminders_enabled;
        if (!Object.keys(changes).length) return { error: 'Dime qué quieres cambiar de la cuenta.' };
        // Boleta nueva y pago a la vez es ambiguo: ¿se pagó la nueva o la anterior?
        if (typeof input.paid === 'boolean' && (changes.billDueDate !== undefined || changes.billAmount !== undefined)) {
            return { error: 'Primero guarda la boleta nueva y después marca el pago, en dos pasos.' };
        }
        const updated = await updateResidentAccount(userId, id, changes);
        const done = input.paid === true ? 'quedó marcada como pagada. CoCo no paga: solo lo registra' : input.paid === false ? 'volvió a quedar pendiente' : 'quedó actualizada';
        return { success: true, cuenta: describeAccount(updated), message: `${accountName(updated)} ${done}.` };
    });
}

// ── Boletas de la comunidad que llegaron por correo ──────────────────────────

export function listInboundBills(communityId: string) {
    return guarded('boletas', async () => {
        const { items, address } = await listInbox(communityId);
        return {
            direccion_para_recibirlas: address,
            boletas: items.map(item => ({
                bill_id: item.id, estado: item.status === 'failed' ? 'no se pudo leer; revísala en Egresos' : 'por registrar', recibida: item.receivedAt.slice(0, 10), asunto: item.subject,
                ...(item.draft ? {
                    descripcion: item.draft.label, monto: item.draft.amount, proveedor: item.draft.provider, categoria: item.draft.category,
                    mes_sugerido: item.draft.suggestedMonth ?? null, prorrateo_sugerido: item.draft.suggestedProrateMethod ?? 'share', advertencias: item.draft.warnings,
                } : {}),
            })),
            nota: items.length ? 'Los datos los leyó una IA del archivo: muéstralos, con sus advertencias, antes de registrar.' : 'No hay boletas por revisar.',
        };
    });
}

export function registerInboundBillForAdmin(communityId: string, userId: string, input: Record<string, unknown>) {
    return guarded('boletas', async () => {
        const id = text(input.bill_id, 36);
        const bill = (await listInbox(communityId)).items.find(item => item.id === id && item.status === 'pending');
        if (!bill) return { error: 'No encontré esa boleta por registrar. Usa el bill_id que devuelve list_inbound_bills.' };
        const expense = await registerInboundBill(communityId, userId, id, {
            month: text(input.month, 7), label: text(input.label, 160), amount: Number(input.amount),
            category: text(input.category, 40) || bill.draft?.category || 'other', provider: text(input.provider, 160) || bill.draft?.provider || '',
            prorateMethod: (text(input.prorate_method, 10) || bill.draft?.suggestedProrateMethod) === 'equal' ? 'equal' : 'share',
        });
        return { success: true, expense_id: expense.id, message: `Registré "${expense.label}" por ${pesos(Number(expense.amount))} en los [egresos](/admin/finanzas/egresos) de ${expense.month}, con la boleta como respaldo.` };
    });
}

// ── Embarcaciones ────────────────────────────────────────────────────────────

export function listMyBoats(user: { id: string; role: string; communityId: string }) {
    return guarded('embarcaciones', async () => {
        const boats = await listBoats(user);
        return { embarcaciones: boats.map(boat => ({ tipo: boat.kind, nombre: boat.name, matricula: boat.registration, largo_m: boat.lengthM, unidad: boat.unitNumber, dueño: boat.ownerName })) };
    });
}

export function registerBoat(user: { id: string; communityId: string; unitId: string | null }, input: Record<string, unknown>) {
    return guarded('embarcaciones', async () => {
        const kind = text(input.kind, 20) as CommunityBoatInput['kind'];
        if (!(BOAT_KINDS as readonly string[]).includes(kind)) return { error: 'Dime qué es: lancha, velero, kayak, moto de agua, bote u otro.' };
        const boat = await createBoat(user, {
            kind, name: text(input.name, 60), registration: text(input.registration, 40), notes: text(input.notes, 300),
            lengthM: given(input.length_m) ? Number(input.length_m) : null,
        });
        return { success: true, boat_id: boat.id, message: `Registré ${boat.name || 'tu embarcación'} en [Embarcaciones](/embarcaciones).` };
    });
}

// ── Técnicos para cuentas personales (sin comunidad) ─────────────────────────

export function listPersonalTechnicians(admin: SupabaseClient, input: Record<string, unknown>) {
    return guarded('técnicos', async () => {
        let query = admin.from('service_providers').select('id, name, category, rating, review_count, bio, specialties')
            .is('community_id', null).is('user_id', null).eq('verified', true).order('rating', { ascending: false }).limit(100);
        const category = text(input.category, 20);
        if (category) query = query.eq('category', category);
        const { data, error } = await query;
        if (error) throw error;
        const bookable = await bookablePersonalTechnicianIds((data ?? []).map(row => String(row.id)));
        const rows = (data ?? []).filter(row => bookable.has(String(row.id))).slice(0, 10);
        return {
            tecnicos: rows.map(row => ({ provider_id: row.id, nombre: row.name, rubro: row.category, nota: row.rating, reseñas: row.review_count, descripcion: String(row.bio ?? '').slice(0, 200), especialidades: row.specialties })),
            nota: rows.length ? undefined : 'Todavía no hay técnicos de ese rubro que reciban solicitudes personales.',
        };
    });
}

export function listMyPersonalTechnicianJobs(userId: string) {
    return guarded('técnicos', async () => ({
        solicitudes: (await listPersonalTechnicianJobs(userId)).slice(0, 20).map(job => ({
            job_id: job.id, tecnico: job.providerName, trabajo: job.description, comuna: job.commune,
            estado: { requested: 'esperando cotización', quoted: 'cotizada, falta tu decisión', hired: 'contratada', declined: 'el técnico no la tomó', cancelled: 'cancelada' }[job.status],
            fecha_pedida: `${job.preferredDate} ${job.preferredTime}`,
            cotizacion: job.quoteAmountClp === null ? null : { monto: job.quoteAmountClp, detalle: job.quoteDetails, fecha: job.quoteDate, hora: job.quoteTime },
        })),
    }));
}

export function requestPersonalTechnicianForUser(admin: SupabaseClient, userId: string, input: Record<string, unknown>) {
    return guarded('técnicos', async () => {
        if (input.share_phone_on_hire !== true) return { error: 'Pregunta si autoriza compartir su teléfono con el técnico, solo si lo contrata. Sin eso no se puede pedir.' };
        const { data, error } = await admin.auth.admin.getUserById(userId);
        if (error || !data.user) return { error: 'No pude verificar tu cuenta.' };
        const digits = text(input.phone, 30).replace(/\D/g, '');
        // "9 1234 5678" es un celular chileno sin el código de país.
        const phone = digits.length === 9 && digits.startsWith('9') ? `+56${digits}` : `+${digits}`;
        const job = await requestPersonalTechnician(userId, Boolean(data.user.email_confirmed_at), {
            providerId: input.provider_id, commune: input.commune, description: input.description, phone,
            preferredDate: input.preferred_date, preferredTime: input.preferred_time, sharePhoneOnHire: true,
        });
        return { success: true, job_id: job.id, message: `Le pedí una cotización a ${job.providerName}. Cuando responda la ves en [Mis solicitudes](/services/my-requests/personal); no contratas nada hasta aceptarla.` };
    });
}

export function decidePersonalTechnicianJob(userId: string, input: Record<string, unknown>) {
    return guarded('técnicos', async () => {
        const action = text(input.decision, 10);
        const job = await personalTechnicianDecision(userId, {
            id: input.job_id, action,
            // El monto que la persona vio en la confirmación debe ser el vigente: si cambió, no se contrata.
            ...(action === 'hire' ? { acceptQuote: true, amountClp: Number(input.quote_amount) } : {}),
        });
        return {
            success: true, job_id: job.id,
            message: job.status === 'hired'
                ? `Contrataste a ${job.providerName} por ${pesos(job.quoteAmountClp ?? 0)}, para el ${job.quoteDate} a las ${job.quoteTime}. Ahora puede ver tu teléfono para coordinar.`
                : `Cancelé la solicitud a ${job.providerName}.`,
        };
    });
}
