import 'server-only';

import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDaysISO, chileTodayISO } from '@/lib/agent-center/chileDate';
import { partialListNote } from './listNotes';

/**
 * Portería y muro: pase QR para una visita (residente), salida de visitas y
 * encomiendas retiradas (conserjería o administración), y comentar una
 * publicación del muro.
 *
 * Las pantallas escriben con la sesión de la persona y la base filtra por RLS.
 * CoCo usa service role, así que aquí cada consulta filtra por la comunidad del
 * perfil autenticado, y quien firma es siempre ese perfil.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS_AHEAD = 60;
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const likeSafe = (value: string) => value.replace(/[%_\\]/g, ' ').trim();
const chileDateTime = (value: unknown) => new Date(String(value)).toLocaleString('es-CL', {
    timeZone: 'America/Santiago', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
type Row = Record<string, unknown>;

/** Primer instante de un día civil en Chile (el desfase cambia entre -03 y -04). */
function chileDayStart(date: string): Date {
    const summer = new Date(`${date}T00:00:00-03:00`);
    return chileTodayISO(summer) === date ? summer : new Date(`${date}T00:00:00-04:00`);
}

function isCalendarDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

// ── Pase QR ──────────────────────────────────────────────────────────────────

export async function createVisitInvitation(
    admin: SupabaseClient,
    actor: { id: string; communityId: string; unitId: string },
    input: Record<string, unknown>,
    now = new Date(),
) {
    const guestName = text(input.guest_name, 120);
    const guestDni = text(input.guest_document, 30);
    // La pantalla exige los dos: conserjería compara el documento al entrar.
    if (guestName.length < 2 || guestDni.length < 4) return { error: 'Necesito el nombre y el RUT o documento de tu visita.' };

    const today = chileTodayISO(now);
    const date = text(input.visit_date, 10) || today;
    if (!isCalendarDate(date)) return { error: 'La fecha debe venir como AAAA-MM-DD.' };
    if (date < today) return { error: 'Esa fecha ya pasó.' };
    if (date > addDaysISO(today, MAX_DAYS_AHEAD)) return { error: `Los pases se crean con hasta ${MAX_DAYS_AHEAD} días de anticipación.` };

    // Hoy: 24 horas desde ahora, igual que la pantalla. Otro día: ese día completo.
    const from = date === today ? now : chileDayStart(date);
    const to = date === today ? new Date(now.getTime() + DAY_MS) : chileDayStart(addDaysISO(date, 1));
    const code = `INV-${randomUUID().slice(0, 8).toUpperCase()}`;
    const { error } = await admin.from('qr_invitations').insert({
        community_id: actor.communityId, resident_id: actor.id, unit_id: actor.unitId,
        guest_name: guestName, guest_dni: guestDni, qr_code: code,
        valid_from: from.toISOString(), valid_to: to.toISOString(),
    });
    if (error) return { error: 'No se pudo crear el pase.' };
    const validity = date === today
        ? `desde ahora hasta el ${chileDateTime(to)}`
        : `todo el ${from.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long' })}`;
    return {
        success: true, code, valid_from: from.toISOString(), valid_to: to.toISOString(),
        message: `Pase de ${guestName}: ${code}, válido ${validity} y para un solo ingreso. Lo ves en [Mis invitados](/resident/invitations).`,
        message_to_share: `Hola ${guestName}, este es tu pase de visita de Convive: ${code}. Muéstralo en conserjería junto a tu documento. Sirve ${date === today ? `hasta el ${chileDateTime(to)}` : validity}.`,
    };
}

/** Los pases del propio residente, para "¿qué pases tengo?" o "¿Ana ya usó el suyo?". */
export async function listMyInvitations(admin: SupabaseClient, actor: { id: string; communityId: string }, now = new Date()) {
    const { data, count, error } = await admin.from('qr_invitations')
        .select('guest_name, qr_code, valid_from, valid_to, status, used_at', { count: 'exact' })
        .eq('community_id', actor.communityId).eq('resident_id', actor.id)
        .order('created_at', { ascending: false }).limit(20);
    if (error) return { error: 'No pude cargar tus pases.' };
    const rows = (data ?? []) as Row[];
    const stateOf = (row: Row) => {
        if (row.status === 'used') return 'usado';
        if (row.status === 'cancelled') return 'cancelado';
        if (row.status === 'expired' || new Date(String(row.valid_to)) < now) return 'vencido';
        return new Date(String(row.valid_from)) > now ? 'vigente desde su fecha' : 'vigente';
    };
    return {
        total: count ?? rows.length,
        pases: rows.map(row => ({
            visita: row.guest_name, codigo: row.qr_code, estado: stateOf(row),
            desde: chileDateTime(row.valid_from), hasta: chileDateTime(row.valid_to),
            usado: row.used_at ? chileDateTime(row.used_at) : undefined,
        })),
        nota: partialListNote(rows.length, count) ?? (rows.length ? undefined : 'No has creado pases de visita.'),
    };
}

// ── Visitas y encomiendas ────────────────────────────────────────────────────

export async function listActiveVisitors(admin: SupabaseClient, communityId: string) {
    const { data, count, error } = await admin.from('visitor_logs')
        .select('id, visitor_name, entry_time, units:unit_id(number)', { count: 'exact' })
        .eq('community_id', communityId).is('exit_time', null)
        .order('entry_time', { ascending: false }).limit(30);
    if (error) return { error: 'No pude cargar las visitas.' };
    const rows = (data ?? []) as unknown as Row[];
    return {
        total: count ?? rows.length,
        visitas: rows.map(row => ({
            visitor_id: row.id, nombre: row.visitor_name, ingreso: chileDateTime(row.entry_time),
            unidad: (row.units as { number?: string } | null)?.number ?? null,
        })),
        nota: partialListNote(rows.length, count) ?? (rows.length ? 'Son las visitas sin salida registrada, de la más reciente a la más antigua.' : 'No hay visitas sin salida registrada.'),
    };
}

export async function registerVisitorExit(admin: SupabaseClient, communityId: string, input: Record<string, unknown>) {
    const visitorId = text(input.visitor_id, 36);
    const name = likeSafe(text(input.visitor_name, 120));
    let query = admin.from('visitor_logs').select('id, visitor_name, entry_time')
        .eq('community_id', communityId).is('exit_time', null).order('entry_time', { ascending: false }).limit(6);
    if (UUID.test(visitorId)) query = query.eq('id', visitorId);
    else if (name) query = query.ilike('visitor_name', `%${name}%`);
    else return { error: 'Dime qué visita salió (el nombre basta).' };
    const { data, error } = await query;
    if (error) return { error: 'No pude buscar la visita.' };
    const rows = (data ?? []) as Row[];
    if (!rows.length) return { error: 'No encontré esa visita sin salida registrada.' };
    if (rows.length > 1) {
        return {
            error: 'Hay varias visitas parecidas. Pregunta cuál y vuelve a llamar con su visitor_id.',
            visitas: rows.map(row => ({ visitor_id: row.id, nombre: row.visitor_name, ingreso: chileDateTime(row.entry_time) })),
        };
    }
    const { data: updated, error: updateError } = await admin.from('visitor_logs')
        .update({ exit_time: new Date().toISOString() })
        .eq('id', String(rows[0].id)).eq('community_id', communityId).is('exit_time', null).select('id').maybeSingle();
    if (updateError || !updated) return { error: 'No se pudo registrar la salida.' };
    return { success: true, message: `Registré la salida de ${rows[0].visitor_name}.` };
}

export async function markPackagePickedUp(admin: SupabaseClient, communityId: string, input: Record<string, unknown>) {
    const packageId = text(input.package_id, 36);
    if (!UUID.test(packageId)) return { error: 'Necesito el id de la encomienda que devuelve get_pending_packages.' };
    const { data, error } = await admin.from('packages')
        .update({ status: 'picked-up', picked_up_at: new Date().toISOString() })
        .eq('id', packageId).eq('community_id', communityId).eq('status', 'pending').select('description').maybeSingle();
    if (error) return { error: 'No se pudo marcar la encomienda.' };
    if (!data) return { error: 'No encontré esa encomienda pendiente en tu comunidad.' };
    return { success: true, message: `Marqué como retirada: ${data.description || 'encomienda'}.` };
}

// ── Muro ─────────────────────────────────────────────────────────────────────

/** El muro muestra lo que publicaron perfiles de la comunidad (igual que la política posts_select). */
export async function listSocialPosts(admin: SupabaseClient, communityId: string) {
    const { data, error } = await admin.from('social_posts')
        .select('id, content, created_at, profiles:author_id!inner(name, community_id), comments:social_comments(content, created_at, profiles:author_id(name))')
        .eq('profiles.community_id', communityId).order('created_at', { ascending: false }).limit(10);
    if (error) return { error: 'No pude cargar el muro.' };
    const rows = (data ?? []) as unknown as Row[];
    return {
        publicaciones: rows.map(row => {
            const comments = [...((row.comments ?? []) as Row[])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
            return {
                post_id: row.id, autor: (row.profiles as { name?: string } | null)?.name ?? 'Vecino',
                texto: String(row.content ?? '').slice(0, 500), fecha: chileDateTime(row.created_at), total_comentarios: comments.length,
                ultimos_comentarios: comments.slice(-3).map(comment => ({
                    autor: (comment.profiles as { name?: string } | null)?.name ?? 'Vecino', texto: String(comment.content ?? '').slice(0, 300),
                })),
            };
        }),
        nota: rows.length ? undefined : 'El muro todavía no tiene publicaciones.',
    };
}

export async function commentSocialPost(admin: SupabaseClient, communityId: string, userId: string, input: Record<string, unknown>) {
    const postId = text(input.post_id, 36);
    const content = text(input.content, 1000);
    if (!UUID.test(postId)) return { error: 'Necesito el post_id que devuelve list_social_posts.' };
    if (!content) return { error: 'Escribe el comentario.' };
    const { data: post, error: postError } = await admin.from('social_posts')
        .select('id, profiles:author_id!inner(community_id)').eq('id', postId).eq('profiles.community_id', communityId).maybeSingle();
    if (postError) return { error: 'No pude revisar la publicación.' };
    if (!post) return { error: 'No encontré esa publicación en el muro de tu comunidad.' };
    const { data, error } = await admin.from('social_comments')
        .insert({ post_id: postId, author_id: userId, community_id: communityId, content }).select('id').single();
    if (error) return { error: 'No se pudo publicar el comentario.' };
    return { success: true, comment_id: data.id, message: 'Comentario publicado en el [muro](/social).' };
}
