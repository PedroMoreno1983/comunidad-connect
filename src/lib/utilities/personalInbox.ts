import { randomBytes } from 'node:crypto';
import { stableNotificationId } from '@/lib/agent-center/utils';
import {
    downloadResendAttachment, inboxAddress, listResendAttachments, tokensFromRecipients, type InboundEmailEvent,
} from '@/lib/finance/billsInbox';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { ResidentBillInbox, ResidentBillProposal, ResidentBillProposalConfirm, ResidentUtilityAccount } from '@/lib/types';
import { hasBillData, isBillPeriod, parsePersonalBill } from './personalBill';
import { PersonalBillReadError, readPersonalBillFile } from './personalBillRead';
import { htmlToText, INBOUND_BILL_LIMIT, MAX_INBOUND_ATTACHMENTS, MAX_PENDING_PROPOSALS, isInlineBillAsset, personalAttachmentKind, pickMatchingAccount } from './personalInboxRules';
import { findUtilityProvider, isPersonalBillService, normalizeCustomerNumber } from './providers';
import { UtilityAccountError, createResidentAccount, listResidentAccounts, updateResidentAccount } from './residentAccounts';

/**
 * Correo personal de boletas. Usa el mismo dominio y el mismo webhook que la
 * bandeja de la comunidad, con un token distinto por persona. La administración
 * no tiene política para leer estas filas.
 */

const TOKEN_CHARS = /^[a-z0-9]{12}$/;

function newToken() {
    const token = randomBytes(9).toString('base64').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 12).padEnd(12, '7');
    if (!TOKEN_CHARS.test(token)) throw new Error('token');
    return token;
}

async function unusedToken() {
    const admin = getSupabaseAdmin();
    for (let attempt = 0; attempt < 5; attempt++) {
        const token = newToken();
        const [{ data: community }, { data: resident }] = await Promise.all([
            admin.from('communities').select('id').eq('bills_inbox_token', token).maybeSingle(),
            admin.from('resident_bill_inboxes').select('user_id').eq('token', token).maybeSingle(),
        ]);
        if (!community && !resident) return token;
    }
    throw new UtilityAccountError('No se pudo crear la dirección. Intenta de nuevo.', 500);
}

export async function ensureResidentInboxToken(userId: string): Promise<string> {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.from('resident_bill_inboxes').select('token').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (data?.token) return String(data.token);
    for (let attempt = 0; attempt < 5; attempt++) {
        const token = await unusedToken();
        const { error: insertError } = await admin.from('resident_bill_inboxes').insert({ user_id: userId, token });
        if (!insertError) return token;
        if (insertError.code !== '23505') throw insertError;
        const { data: again } = await admin.from('resident_bill_inboxes').select('token').eq('user_id', userId).maybeSingle();
        if (again?.token) return String(again.token);
    }
    throw new UtilityAccountError('No se pudo crear la dirección. Intenta de nuevo.', 500);
}

export async function rotateResidentInboxToken(userId: string): Promise<string> {
    await ensureResidentInboxToken(userId);
    const admin = getSupabaseAdmin();
    for (let attempt = 0; attempt < 5; attempt++) {
        const token = await unusedToken();
        const { data, error } = await admin.from('resident_bill_inboxes')
            .update({ token, rotated_at: new Date().toISOString() })
            .eq('user_id', userId).select('token').maybeSingle();
        if (!error && data?.token) return String(data.token);
        if (error && error.code !== '23505') throw error;
    }
    throw new UtilityAccountError('No se pudo cambiar la dirección. Intenta de nuevo.', 500);
}

type ProposalRow = {
    id: string; account_id: string | null; from_address: string; subject: string; file_name: string;
    customer_number: string | null; company: string | null; provider: string | null; service: string | null;
    amount: number | null; due_date: string | null; service_period: string | null; note: string | null; received_at: string;
};

function mapProposal(row: ProposalRow, ambiguous: boolean): ResidentBillProposal {
    return {
        id: row.id,
        accountId: row.account_id,
        from: row.from_address,
        subject: row.subject,
        fileName: row.file_name,
        customerNumber: row.customer_number,
        company: row.company || null,
        provider: row.provider,
        service: isPersonalBillService(row.service) ? row.service : null,
        amount: row.amount,
        dueDate: row.due_date,
        servicePeriod: row.service_period,
        note: row.note || '',
        receivedAt: row.received_at,
        ambiguousAccount: ambiguous,
    };
}

export async function listResidentBillInbox(userId: string): Promise<ResidentBillInbox> {
    const token = await ensureResidentInboxToken(userId);
    const admin = getSupabaseAdmin();
    const [{ data, error }, accounts] = await Promise.all([
        admin.from('resident_bill_proposals')
            .select('id, account_id, from_address, subject, file_name, customer_number, company, provider, service, amount, due_date, service_period, note, received_at')
            .eq('user_id', userId).eq('status', 'pending')
            .order('received_at', { ascending: false }).limit(20),
        listResidentAccounts(userId),
    ]);
    if (error) throw error;
    return {
        address: inboxAddress(token),
        proposals: ((data ?? []) as ProposalRow[]).map(row => mapProposal(row, pickMatchingAccount(accounts, row.customer_number).ambiguous && !row.account_id)),
    };
}

export async function confirmResidentProposal(userId: string, id: string, input: ResidentBillProposalConfirm): Promise<ResidentUtilityAccount> {
    const provider = findUtilityProvider(String(input.provider || ''));
    if (!provider) throw new UtilityAccountError('Elige la empresa de la lista.');
    const admin = getSupabaseAdmin();
    // La primera petición se queda con la propuesta. La segunda, en otra pestaña, ya no la ve pendiente.
    const { data: claimed, error } = await admin.from('resident_bill_proposals')
        .update({ status: 'confirmed', decided_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', userId).eq('status', 'pending')
        .select('id, account_id').maybeSingle();
    if (error) throw error;
    if (!claimed) throw new UtilityAccountError('Esa boleta ya no está pendiente.', 404);
    try {
        const accounts = await listResidentAccounts(userId);
        const customerNumber = normalizeCustomerNumber(input.customerNumber);
        const matched = accounts.find(account => account.provider === provider.id && account.customerNumber === customerNumber);
        const linked = claimed.account_id ? accounts.find(account => account.id === claimed.account_id) : undefined;
        const sameLinked = linked && linked.provider === provider.id && linked.customerNumber === customerNumber ? linked : undefined;
        const bill = {
            billDueDate: input.dueDate ?? null,
            billAmount: input.amount ?? null,
            billPeriod: input.servicePeriod && isBillPeriod(input.servicePeriod) ? input.servicePeriod : null,
        };
        const target = matched ?? sameLinked;
        const account = target
            ? await updateResidentAccount(userId, target.id, bill)
            : await createResidentAccount(userId, {
                service: provider.service, provider: provider.id, customerNumber, alias: input.alias, remindersEnabled: true, ...bill,
            });
        const { error: linkError } = await admin.from('resident_bill_proposals')
            .update({ account_id: account.id })
            .eq('id', id).eq('user_id', userId).eq('status', 'confirmed');
        if (linkError) throw linkError;
        return account;
    } catch (failure) {
        await admin.from('resident_bill_proposals')
            .update({ status: 'pending', decided_at: null })
            .eq('id', id).eq('user_id', userId).eq('status', 'confirmed');
        throw failure;
    }
}

export async function discardResidentProposal(userId: string, id: string) {
    const { data, error } = await getSupabaseAdmin().from('resident_bill_proposals')
        .update({ status: 'discarded', decided_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', userId).eq('status', 'pending').select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new UtilityAccountError('Esa boleta ya no está pendiente.', 404);
}

async function resendEmailText(emailId: string): Promise<string> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) throw new Error('RESEND_API_KEY no configurada');
    const response = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) throw new Error(`Resend respondió ${response.status} al pedir el correo.`);
    const body = await response.json() as { text?: string; html?: string };
    const text = String(body.text || '').trim();
    return (text || htmlToText(String(body.html || ''))).slice(0, 80_000);
}

type InsertProposal = {
    userId: string; emailId: string; attachmentId: string; from: string; subject: string; fileName: string;
    customerNumber: string | null; company: string; provider: string | null; service: string | null;
    amount: number | null; dueDate: string | null; servicePeriod: string | null; accountId: string | null; note: string;
};

async function insertProposal(row: InsertProposal) {
    const { error } = await getSupabaseAdmin().from('resident_bill_proposals').insert({
        user_id: row.userId, email_id: row.emailId, attachment_id: row.attachmentId,
        from_address: row.from.slice(0, 200), subject: row.subject.slice(0, 300), file_name: row.fileName.slice(0, 200),
        customer_number: row.customerNumber, company: row.company.slice(0, 80), provider: row.provider, service: row.service,
        amount: row.amount, due_date: row.dueDate, service_period: row.servicePeriod, account_id: row.accountId,
        note: row.note.slice(0, 300), status: 'pending',
    });
    if (error && error.code !== '23505') throw error;
    return !error;
}

type InboundFile = { id: string; fileName: string; mime: string; bytes: Buffer };

/** Baja una sola vez los adjuntos que parecen boletas. Logos y firmas no entran. */
async function loadBillFiles(emailId: string): Promise<InboundFile[]> {
    const listed = await listResendAttachments(emailId);
    const bills = listed
        .filter(item => personalAttachmentKind(item) && !isInlineBillAsset(item) && (item.size == null || item.size <= INBOUND_BILL_LIMIT))
        .slice(0, MAX_INBOUND_ATTACHMENTS);
    const files: InboundFile[] = [];
    for (const attachment of bills) {
        const mime = personalAttachmentKind(attachment) || 'application/octet-stream';
        files.push({
            id: String(attachment.id),
            fileName: String(attachment.filename || 'boleta').slice(0, 200),
            mime,
            bytes: await downloadResendAttachment(attachment.download_url, INBOUND_BILL_LIMIT),
        });
    }
    return files;
}

async function storeProposalsForUser(input: { userId: string; emailId: string; from: string; subject: string; files: InboundFile[] }) {
    const admin = getSupabaseAdmin();
    const { count, error: countError } = await admin.from('resident_bill_proposals')
        .select('id', { count: 'exact', head: true }).eq('user_id', input.userId).eq('status', 'pending');
    if (countError) throw countError;
    if ((count ?? 0) >= MAX_PENDING_PROPOSALS) return 0;

    const { data: profile, error: profileError } = await admin.from('profiles').select('community_id, role').eq('id', input.userId).maybeSingle();
    if (profileError) throw profileError;
    const context = {
        userId: input.userId,
        communityId: typeof profile?.community_id === 'string' ? profile.community_id : null,
        role: typeof profile?.role === 'string' ? profile.role : 'resident',
    };
    const accounts = await listResidentAccounts(input.userId);
    const base = { userId: input.userId, emailId: input.emailId, from: input.from, subject: input.subject };
    let stored = 0;
    let company = '';
    let produced = false;
    for (const file of input.files) {
        let note = '';
        let bill = parsePersonalBill('');
        try {
            const upload = new File([Uint8Array.from(file.bytes)], file.fileName, { type: file.mime });
            // El titular ya eligió reenviar el adjunto a su casilla privada (lectura asistida como antes).
            bill = await readPersonalBillFile(upload, context, { pdf: INBOUND_BILL_LIMIT, image: INBOUND_BILL_LIMIT, allowVision: true });
            if (hasBillData(bill)) produced = true;
        } catch (error) {
            if (error instanceof PersonalBillReadError && error.retry) throw error;
            if (error instanceof Error && /No se pudo bajar el adjunto \((?:429|5\d\d)\)/.test(error.message)) throw error;
            note = error instanceof Error ? error.message : 'No pude leer el archivo. Complétalo a mano.';
        }
        const match = pickMatchingAccount(accounts, bill.customerNumber);
        const provider = bill.provider ? findUtilityProvider(bill.provider) : undefined;
        const inserted = await insertProposal({
            ...base, attachmentId: file.id, fileName: file.fileName, customerNumber: bill.customerNumber,
            company: bill.company || '', provider: provider?.id ?? null, service: provider?.service ?? null,
            amount: bill.amount, dueDate: bill.dueDate, servicePeriod: bill.servicePeriod, accountId: match.accountId,
            note: note || (match.ambiguous ? 'El n° de cliente coincide con más de una cuenta. Elige cuál al confirmar.' : ''),
        });
        if (inserted) {
            stored += 1;
            if (!company && provider) company = provider.name;
        }
    }
    // El logo no trae la boleta: los datos suelen estar en el cuerpo del correo.
    if (!produced) {
        const text = await resendEmailText(input.emailId);
        const bill = parsePersonalBill(text);
        if (hasBillData(bill) || input.files.length === 0) {
            const match = pickMatchingAccount(accounts, bill.customerNumber);
            const inserted = await insertProposal({
                ...base, attachmentId: 'body', fileName: 'correo', customerNumber: bill.customerNumber,
                company: bill.company || '', provider: bill.provider, service: bill.provider ? findUtilityProvider(bill.provider)?.service ?? null : null,
                amount: bill.amount, dueDate: bill.dueDate, servicePeriod: bill.servicePeriod, accountId: match.accountId,
                note: hasBillData(bill) ? '' : 'No encontré una boleta en el correo. Complétala a mano o reenvía el PDF.',
            });
            if (inserted) {
                stored += 1;
                if (!company) company = bill.company || '';
            }
        }
    }
    if (stored > 0 && context.communityId) {
        await admin.from('notifications').upsert({
            id: stableNotificationId('personal-bill', input.userId, input.emailId),
            user_id: input.userId, community_id: context.communityId, type: 'info', category: 'personal_bill',
            title: company ? `Llegó una boleta de ${company}` : 'Llegó una boleta a tu correo',
            body: 'Revísala y confírmala en Cuentas. La administración no ve estos datos.',
            link: '/resident/servicios',
        }, { onConflict: 'id', ignoreDuplicates: true }).then(() => undefined, () => undefined);
    }
    return stored;
}

/** Correo que no era de una comunidad: puede ser la dirección personal de uno o más residentes. */
export async function handlePersonalInbound(event: InboundEmailEvent) {
    if (event.type !== 'email.received' || !event.data?.email_id) return { ignored: 'not_received_event' };
    const data = event.data;
    const tokens = tokensFromRecipients([...(data.to ?? []), ...(data.cc ?? []), ...(data.received_for ?? [])]);
    if (!tokens.length) return { ignored: 'unknown_recipient' };
    const admin = getSupabaseAdmin();
    const { data: inboxes, error: inboxError } = await admin.from('resident_bill_inboxes').select('user_id').in('token', tokens);
    if (inboxError) throw inboxError;
    const userIds = [...new Set((inboxes ?? []).map(row => String(row.user_id)).filter(Boolean))];
    if (!userIds.length) return { ignored: 'unknown_recipient' };

    const emailId = String(data.email_id);
    const files = await loadBillFiles(emailId);
    const from = String(data.from || '');
    const subject = String(data.subject || '');
    let stored = 0;
    for (const userId of userIds) {
        stored += await storeProposalsForUser({ userId, emailId, from, subject, files });
    }
    return { users: userIds.length, stored, attachments: files.length };
}
