import 'server-only';

import { NextResponse } from 'next/server';
import { chileTodayISO } from '@/lib/agent-center/chileDate';
import { isInternalProvider } from '@/lib/services/providerPortal';
import { validServiceSchedule } from '@/lib/services/requestLifecycle';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { PersonalTechnicianJob, PersonalTechnicianJobStatus } from '@/lib/types';

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const JOB_FIELDS = 'id, provider_id, commune, description, requester_phone, preferred_date, preferred_time, status, quote_amount_clp, quote_details, quote_date, quote_time, service_providers(name)';
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store' };

export class PersonalTechnicianError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
}

function fail(message: string, status: number): never {
    throw new PersonalTechnicianError(message, status);
}

export function personalTechnicianReply(body: unknown, status = 200) {
    return NextResponse.json(body, { status, headers: PRIVATE_HEADERS });
}

export function personalTechnicianFailure(error: unknown) {
    return error instanceof PersonalTechnicianError
        ? personalTechnicianReply({ error: error.message }, error.status)
        : personalTechnicianReply({ error: 'No pudimos completar la acción. Intenta nuevamente.' }, 500);
}

export async function personalTechnicianBody(request: Request): Promise<Record<string, unknown>> {
    if (!request.headers.get('content-type')?.startsWith('application/json')) fail('Solicitud no válida.', 400);
    const raw = await request.text();
    if (raw.length > 8000) fail('La solicitud es demasiado larga.', 413);
    const parsed: unknown = (() => { try { return JSON.parse(raw); } catch { return null; } })();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('Solicitud no válida.', 400);
    return parsed as Record<string, unknown>;
}

export async function personalTechnicianUser() {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) fail('Inicia sesión para continuar.', 401);
    return user;
}

function inputText(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
}

function inputId(value: unknown) {
    const id = inputText(value);
    if (!UUID.test(id)) fail('Identificador no válido.', 400);
    return id;
}

function inputSchedule(dateInput: unknown, timeInput: unknown) {
    const date = inputText(dateInput);
    const time = inputText(timeInput);
    if (!validServiceSchedule(date, time) || date < chileTodayISO()) fail('Elige una fecha y hora vigentes.', 400);
    return { date, time };
}

function serializeJob(row: Record<string, unknown>, showPhone = false): PersonalTechnicianJob {
    const relation: unknown = Array.isArray(row.service_providers) ? row.service_providers[0] : row.service_providers;
    const providerName = relation && typeof relation === "object" && "name" in relation ? relation.name : null;
    return {
        id: String(row.id),
        providerId: String(row.provider_id),
        providerName: typeof providerName === 'string' ? providerName : 'Técnico de la Red Convive',
        commune: String(row.commune),
        description: String(row.description),
        preferredDate: String(row.preferred_date),
        preferredTime: String(row.preferred_time).slice(0, 5),
        status: row.status as PersonalTechnicianJobStatus,
        quoteAmountClp: row.quote_amount_clp == null ? null : Number(row.quote_amount_clp),
        quoteDetails: row.quote_details == null ? null : String(row.quote_details),
        quoteDate: row.quote_date == null ? null : String(row.quote_date),
        quoteTime: row.quote_time == null ? null : String(row.quote_time).slice(0, 5),
        // Pre-contract coordination uses the platform; the agreed phone is only shared after hire.
        requesterPhone: showPhone && row.status === 'hired' ? String(row.requester_phone) : null,
    };
}

async function networkPortalProvider(id: string) {
    const { data, error } = await getSupabaseAdmin().from('service_providers')
        .select('id, name, verified, community_id, user_id').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data || data.community_id !== null || data.user_id !== null || isInternalProvider(data)) fail('Técnico no disponible.', 404);
    return data;
}

export async function bookablePersonalTechnicianIds(ids: string[]) {
    if (!ids.length) return new Set<string>();
    const admin = getSupabaseAdmin();
    const idsIn = [...new Set(ids)];
    const choices = await Promise.all([
        admin.from('personal_technician_enrollments').select('provider_id').in('provider_id', idsIn),
        admin.from('service_provider_links').select('provider_id').in('provider_id', idsIn)
            .is('community_id', null).is('revoked_at', null).gt('expires_at', new Date().toISOString()),
    ]);
    if (choices.some(choice => choice.error)) return new Set<string>();
    const active = new Set((choices[1].data ?? []).map(row => String(row.provider_id)));
    return new Set((choices[0].data ?? []).map(row => String(row.provider_id)).filter(id => active.has(id)));
}

export async function requestPersonalTechnician(userId: string, verifiedEmail: boolean, input: Record<string, unknown>) {
    if (!verifiedEmail) fail('Confirma tu correo antes de pedir una cotización.', 403);
    const admin = getSupabaseAdmin();
    const providerId = inputId(input.providerId);
    const commune = inputText(input.commune);
    const description = inputText(input.description);
    const phone = inputText(input.phone).replace(/[\s().-]/g, '');
    const schedule = inputSchedule(input.preferredDate, input.preferredTime);
    if (commune.length < 2 || commune.length > 70 || description.length < 12 || description.length > 1200 ||
        !/^\+[1-9]\d{7,14}$/.test(phone) || input.sharePhoneOnHire !== true) {
        fail('Revisa la comuna, el trabajo y el teléfono. Debes autorizar compartir el teléfono solo si contratas.', 400);
    }
    const { data: profile, error: profileError } = await admin.from('profiles')
        .select('role, community_id').eq('id', userId).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.role !== 'resident' || profile.community_id !== null) fail('Esta opción es para cuentas personales.', 403);

    const provider = await networkPortalProvider(providerId);
    if (provider.verified !== true || !(await bookablePersonalTechnicianIds([providerId])).has(providerId)) {
        fail('Este técnico todavía no recibe solicitudes personales.', 409);
    }

    const { data, error } = await admin.from('personal_technician_jobs').insert({
        requester_id: userId, provider_id: providerId, commune, description, requester_phone: phone,
        preferred_date: schedule.date, preferred_time: schedule.time,
    }).select(JOB_FIELDS).single();
    if (error?.code === '23505') fail('Ya tienes una solicitud activa con este técnico. Revísala en Mis solicitudes.', 409);
    if (error || !data) throw error ?? new Error('Missing inserted job');
    return serializeJob(data);
}

export async function listPersonalTechnicianJobs(userId: string) {
    const { data, error } = await getSupabaseAdmin().from('personal_technician_jobs')
        .select(JOB_FIELDS).eq('requester_id', userId).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return (data ?? []).map(row => serializeJob(row));
}

export async function personalTechnicianDecision(userId: string, input: Record<string, unknown>) {
    const id = inputId(input.id);
    const action = input.action;
    if (action !== 'hire' && action !== 'cancel') fail('Acción no válida.', 400);
    const admin = getSupabaseAdmin();
    const { data: job, error: lookupError } = await admin.from('personal_technician_jobs')
        .select('id, status, provider_id, quote_date, quote_amount_clp').eq('id', id).eq('requester_id', userId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!job) fail('Solicitud no encontrada.', 404);
    const now = new Date().toISOString();
    if (action === 'hire') {
        if (job.status !== 'quoted' || input.acceptQuote !== true || input.amountClp !== job.quote_amount_clp) {
            fail('Revisa y confirma la cotización vigente antes de contratar.', 409);
        }
        if (!job.quote_date || String(job.quote_date) < chileTodayISO()) fail('La fecha de la cotización ya pasó. Pide una nueva.', 409);
        const [provider, portal] = await Promise.all([
            networkPortalProvider(String(job.provider_id)),
            admin.from('service_provider_links').select('id').eq('provider_id', job.provider_id)
                .is('community_id', null).is('revoked_at', null).gt('expires_at', now).limit(1).maybeSingle(),
        ]);
        if (portal.error) throw portal.error;
        if (provider.verified !== true || !portal.data) fail('Este técnico ya no está disponible para contratación.', 409);
    } else if (!['requested', 'quoted'].includes(job.status)) {
        fail('Esta solicitud ya está cerrada.', 409);
    }
    const { data, error } = await admin.from('personal_technician_jobs')
        .update(action === 'hire' ? { status: 'hired', hired_at: now, updated_at: now } : { status: 'cancelled', updated_at: now })
        .eq('id', id).eq('requester_id', userId).eq('status', job.status).select(JOB_FIELDS).maybeSingle();
    if (error) throw error;
    if (!data) fail('La solicitud cambió. Actualiza la página.', 409);
    return serializeJob(data);
}

export async function personalTechnicianInbox(providerId: string) {
    const provider = await networkPortalProvider(providerId);
    const admin = getSupabaseAdmin();
    const [enrollment, jobs] = await Promise.all([
        admin.from('personal_technician_enrollments').select('provider_id').eq('provider_id', providerId).maybeSingle(),
        admin.from('personal_technician_jobs').select(JOB_FIELDS).eq('provider_id', providerId).order('created_at', { ascending: false }).limit(100),
    ]);
    if (enrollment.error || jobs.error) throw enrollment.error ?? jobs.error;
    return { verified: provider.verified === true, optedIn: Boolean(enrollment.data),
        jobs: (jobs.data ?? []).map(row => serializeJob(row, true)) };
}

export async function personalTechnicianReplyFromProvider(providerId: string, input: Record<string, unknown>) {
    const provider = await networkPortalProvider(providerId);
    const admin = getSupabaseAdmin();
    if (input.action === 'enroll') {
        if (typeof input.enabled !== 'boolean') fail('Selecciona una opción válida.', 400);
        if (input.enabled && provider.verified !== true) fail('Convive debe verificar tu perfil antes de recibir solicitudes personales.', 409);
        const query = admin.from('personal_technician_enrollments');
        const result = input.enabled
            ? await query.insert({ provider_id: providerId })
            : await query.delete().eq('provider_id', providerId);
        if (result.error && !(input.enabled && result.error.code === '23505')) throw result.error;
        return { optedIn: input.enabled };
    }

    const id = inputId(input.id);
    const action = input.action;
    const now = new Date().toISOString();
    let patch;
    if (action === 'quote') {
        if (provider.verified !== true) fail('Tu perfil debe estar verificado para cotizar.', 409);
        const amount = input.amountClp;
        const details = inputText(input.details);
        const schedule = inputSchedule(input.date, input.time);
        if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > 10000000 ||
            details.length < 5 || details.length > 1000) fail('Ingresa un total en pesos y detalla qué incluye.', 400);
        patch = { status: 'quoted', quote_amount_clp: amount, quote_details: details, quote_date: schedule.date,
            quote_time: schedule.time, updated_at: now };
    } else if (action === 'decline') {
        patch = { status: 'declined', updated_at: now };
    } else {
        fail('Acción no válida.', 400);
    }
    const { data, error } = await admin.from('personal_technician_jobs').update(patch).eq('id', id).eq('provider_id', providerId)
        .eq('status', 'requested').select(JOB_FIELDS).maybeSingle();
    if (error) throw error;
    if (!data) fail('La solicitud ya no está pendiente o no pertenece a tu perfil.', 409);
    return { job: serializeJob(data, true) };
}
