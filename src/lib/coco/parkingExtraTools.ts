import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Estacionamientos, lo que faltaba: extender una reserva (conductor), fijar
 * los horarios de disponibilidad del estacionamiento propio (dueño), y ver y
 * resolver solicitudes de conductores externos (administración).
 *
 * Extender y resolver delegan en funciones de base (coco_extend_parking_booking,
 * coco_review_parking_community_access), las mismas reglas que la pantalla.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
type Row = Record<string, unknown>;

export async function extendParkingBooking(admin: SupabaseClient, userId: string, input: Record<string, unknown>) {
    const bookingId = text(input.booking_id, 36);
    if (!UUID.test(bookingId)) return { error: 'Necesito el reserva_id que devuelve get_my_parking.' };
    const minutes = Math.round(Number(input.additional_minutes));
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 720) return { error: 'La extensión va de 1 a 720 minutos (12 horas).' };
    const { data, error } = await admin.rpc('coco_extend_parking_booking', { p_user_id: userId, p_booking_id: bookingId, p_additional_minutes: minutes });
    if (error) return { error: error.message || 'No se pudo extender la reserva.' };
    const row = (Array.isArray(data) ? data[0] : data) as Row | null;
    const extra = Number(row?.additional_amount ?? 0);
    const until = row?.new_ends_at ? new Date(String(row.new_ends_at)).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';
    return {
        success: true,
        message: `Extendí tu reserva${until ? ` hasta el ${until}` : ''}. ${extra > 0 ? `Se suman $${extra.toLocaleString('es-CL')} al cobro.` : 'No tiene costo adicional (tope diario).'}`,
    };
}

export async function setMySpotAvailability(admin: SupabaseClient, userId: string, input: Record<string, unknown>) {
    const spotId = text(input.listing_id, 36);
    if (!UUID.test(spotId)) return { error: 'Necesito el listing_id del estacionamiento (list_my_listings).' };
    const { data: spot } = await admin.from('parking_spots').select('id, label, owner_id').eq('id', spotId).maybeSingle();
    if (!spot || spot.owner_id !== userId) return { error: 'No encontré ese estacionamiento entre los tuyos.' };

    const raw = Array.isArray(input.windows) ? input.windows as Row[] : [];
    const windows = raw.map(w => ({ weekday: Number(w.weekday), start: text(w.start_time, 5), end: text(w.end_time, 5) }));
    const invalid = windows.find(w => !Number.isInteger(w.weekday) || w.weekday < 0 || w.weekday > 6 || !TIME.test(w.start) || !TIME.test(w.end) || w.start >= w.end);
    if (invalid) return { error: 'Cada horario necesita día (0 = domingo … 6 = sábado), inicio y término HH:MM, con el término después del inicio.' };
    if (windows.length > 28) return { error: 'Son demasiados tramos; agrupa los horarios.' };

    // Igual que la pantalla: reemplaza todas las ventanas del estacionamiento.
    const { error: deleteError } = await admin.from('parking_spot_availability').delete().eq('spot_id', spotId);
    if (deleteError) return { error: 'No se pudieron actualizar los horarios.' };
    if (windows.length) {
        const { error } = await admin.from('parking_spot_availability').insert(
            windows.map(w => ({ spot_id: spotId, weekday: w.weekday, start_time: w.start, end_time: w.end })),
        );
        if (error) return { error: 'Se borraron los horarios anteriores pero no se pudieron guardar los nuevos; vuelve a intentarlo.' };
    }
    const summary = windows.map(w => `${DAYS[w.weekday]} ${w.start}–${w.end}`).join(', ');
    return { success: true, message: windows.length ? `Horarios de "${spot.label}": ${summary}.` : `"${spot.label}" quedó sin horarios: no recibe reservas hasta que agregues alguno.` };
}

export async function listParkingAccessRequests(admin: SupabaseClient, communityId: string) {
    const { data, error } = await admin.from('parking_community_access')
        .select('id, driver_id, message, created_at').eq('community_id', communityId).eq('status', 'pending').limit(20);
    if (error) return { error: 'No pude cargar las solicitudes de acceso.' };
    const rows = (data ?? []) as Row[];
    const driverIds = rows.map(r => String(r.driver_id));
    const { data: drivers } = driverIds.length
        ? await admin.from('parking_drivers').select('id, full_name, plate').in('id', driverIds)
        : { data: [] };
    const byId = new Map(((drivers ?? []) as Row[]).map(d => [String(d.id), d]));
    return {
        solicitudes: rows.map(r => {
            const driver = byId.get(String(r.driver_id));
            return { access_id: r.id, conductor: driver?.full_name ?? 'Conductor', patente: driver?.plate, mensaje: r.message };
        }),
        nota: rows.length ? undefined : 'No hay solicitudes de conductores externos.',
    };
}

export async function reviewParkingAccess(admin: SupabaseClient, adminId: string, input: Record<string, unknown>) {
    const accessId = text(input.access_id, 36);
    if (!UUID.test(accessId)) return { error: 'Necesito el access_id que devuelve list_parking_access_requests.' };
    if (typeof input.approve !== 'boolean') return { error: 'Indica si se aprueba (approve: true) o se rechaza (false).' };
    const { error } = await admin.rpc('coco_review_parking_community_access', {
        p_user_id: adminId, p_access_id: accessId, p_approved: input.approve, p_reason: text(input.reason, 300) || null,
    });
    if (error) return { error: error.message || 'No se pudo resolver la solicitud.' };
    return {
        success: true,
        message: input.approve
            ? 'Conductor aprobado: ya puede reservar estacionamientos de la comunidad.'
            : 'Solicitud rechazada. Si tenía reservas futuras, se cancelaron.',
    };
}

/**
 * Califica una reserva terminada (1 a 5 estrellas). Sin booking_id, la última
 * reserva que el residente terminó: get_my_parking solo lista las vigentes, y
 * "califica el estacionamiento de ayer" es lo que se pide.
 */
export async function rateParkingBooking(admin: SupabaseClient, userId: string, input: Record<string, unknown>) {
    const rating = Math.round(Number(input.rating));
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) return { error: 'La calificación va de 1 a 5 estrellas.' };

    let bookingId = text(input.booking_id, 36);
    let label = '';
    if (!UUID.test(bookingId)) {
        const { data: driver } = await admin.from('parking_drivers').select('id').eq('user_id', userId).maybeSingle();
        if (!driver) return { error: 'No tienes reservas de estacionamiento.' };
        const { data: last } = await admin.from('parking_bookings')
            .select('id, ends_at, parking_spots(label)')
            .eq('driver_id', String(driver.id))
            .lt('ends_at', new Date().toISOString())
            .not('status', 'in', '(cancelled,no_show)')
            .order('ends_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (!last) return { error: 'No tienes reservas terminadas para calificar.' };
        bookingId = String(last.id);
        label = String((last.parking_spots as { label?: string } | null)?.label ?? '');
    }

    const { error } = await admin.rpc('coco_rate_parking_booking', {
        p_user_id: userId, p_booking_id: bookingId, p_rating: rating, p_comment: text(input.comment, 500) || null,
    });
    if (error) return { error: error.message || 'No se pudo guardar la calificación.' };
    return { success: true, message: `Guardé tu calificación de ${rating} ${rating === 1 ? 'estrella' : 'estrellas'}${label ? ` para "${label}"` : ''}. Gracias.` };
}

// ── Estacionar en otro condominio ────────────────────────────────────────────

/** Condominios que arriendan a conductores externos y en qué va la solicitud de esta persona. */
export async function listExternalParkingCommunities(admin: SupabaseClient, communityId: string, userId: string) {
    const [{ data: spots, error }, { data: driver }] = await Promise.all([
        admin.from('parking_spots').select('community_id, hourly_rate, communities!inner(name, address, parking_external_enabled)')
            .eq('status', 'published').eq('allows_external', true).eq('communities.parking_external_enabled', true)
            .neq('community_id', communityId).limit(200),
        admin.from('parking_drivers').select('id').eq('user_id', userId).maybeSingle(),
    ]);
    if (error) return { error: 'No pude consultar los estacionamientos de otros condominios.' };
    const { data: access } = driver
        ? await admin.from('parking_community_access').select('community_id, status, review_reason').eq('driver_id', String(driver.id))
        : { data: [] };
    const accessOf = new Map(((access ?? []) as Row[]).map(row => [String(row.community_id), row]));
    const communities = new Map<string, { nombre: string; direccion: string | null; cupos: number; desde_por_hora: number | null }>();
    for (const spot of (spots ?? []) as unknown as Row[]) {
        const community = spot.communities as { name?: string; address?: string } | null;
        const entry = communities.get(String(spot.community_id)) ?? { nombre: community?.name ?? 'Condominio', direccion: community?.address ?? null, cupos: 0, desde_por_hora: null };
        const rate = Number(spot.hourly_rate) || null;
        entry.cupos += 1;
        if (rate && (entry.desde_por_hora === null || rate < entry.desde_por_hora)) entry.desde_por_hora = rate;
        communities.set(String(spot.community_id), entry);
    }
    const status: Record<string, string> = { approved: 'aprobado', pending: 'en revisión', rejected: 'rechazado' };
    return {
        vehiculo_registrado: Boolean(driver),
        condominios: [...communities].slice(0, 20).map(([id, entry]) => {
            const mine = accessOf.get(id);
            return { community_id: id, ...entry, mi_acceso: mine ? status[String(mine.status)] ?? 'sin solicitar' : 'sin solicitar', ...(mine?.review_reason ? { motivo: mine.review_reason } : {}) };
        }),
        nota: communities.size ? undefined : 'Ningún otro condominio está arrendando a conductores externos por ahora.',
    };
}

export async function requestParkingAccess(admin: SupabaseClient, userId: string, input: Record<string, unknown>) {
    const communityId = text(input.community_id, 36);
    if (!UUID.test(communityId)) return { error: 'Necesito el community_id que devuelve list_external_parking.' };
    const { error } = await admin.rpc('coco_request_parking_community_access', { p_user_id: userId, p_community_id: communityId, p_message: text(input.message, 500) });
    if (error) return { error: error.message || 'No se pudo enviar la solicitud.' };
    return { success: true, message: 'Solicitud enviada. La administración de ese condominio revisará tu vehículo; cuando la apruebe podrás reservar en [Estacionamientos](/estacionamientos).' };
}
