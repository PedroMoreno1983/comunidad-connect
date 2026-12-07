import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { chileTodayISO } from '@/lib/agent-center/chileDate';
import { cocoWritesAllowed } from '@/lib/coco/autonomy';

export const COCO_AUTONOMY_OFF_MESSAGE = 'La administración apagó las acciones automáticas de CoCo en esta comunidad. Puedo orientar, pero no cambiar datos.';
export const COCO_DAILY_LIMIT_MESSAGE = 'Llegaste al máximo de acciones de CoCo por hoy. Mañana se reinicia.';
export const COCO_AUTONOMY_UNVERIFIED_MESSAGE = 'No pude confirmar que CoCo tenga permiso para hacer cambios ahora, así que no hice nada. Intenta de nuevo en unos minutos o hazlo desde la pantalla.';

function unverified(reason: string, detail?: unknown): { error: string } {
    console.error(`[CoCo autonomyGate] Escritura bloqueada: ${reason}`, detail ?? '');
    return { error: COCO_AUTONOMY_UNVERIFIED_MESSAGE };
}

/**
 * null si puede escribir. Un objeto { error } si la comunidad apagó CoCo, si la
 * persona se pasó del tope diario o si no se pudo verificar alguna de las dos
 * cosas. Falla cerrado: ante cualquier error de la base, CoCo no escribe.
 */
export async function blockCoCoWrite(user: { role?: string; user_id?: string; community_id?: string }): Promise<{ error: string } | null> {
    if (!user.community_id) return null;
    try {
        const admin = getSupabaseAdmin();
        const flag = await admin.from('communities').select('coco_autonomy').eq('id', user.community_id).maybeSingle();
        if (flag.error) return unverified('no se pudo leer coco_autonomy', flag.error);
        if (!flag.data) return unverified(`la comunidad ${user.community_id} no existe`);
        if (flag.data.coco_autonomy !== true) {
            // false es el interruptor apagado. Cualquier otro valor no es un "sí".
            return flag.data.coco_autonomy === false
                ? { error: COCO_AUTONOMY_OFF_MESSAGE }
                : unverified('coco_autonomy sin valor booleano', flag.data.coco_autonomy);
        }
        if (!user.user_id) return null;
        const start = `${chileTodayISO()}T00:00:00.000Z`;
        const { count, error } = await admin
            .from('operation_events')
            .select('id', { count: 'exact', head: true })
            .eq('community_id', user.community_id)
            .eq('actor_id', user.user_id)
            .like('action', 'coco.tool.%')
            .gte('created_at', start);
        if (error) return unverified('no se pudo contar las acciones del día', error);
        if (typeof count !== 'number') return unverified('el conteo de acciones del día vino vacío');
        if (!cocoWritesAllowed(count, user.role)) return { error: COCO_DAILY_LIMIT_MESSAGE };
        return null;
    } catch (err) {
        return unverified('excepción al verificar', err);
    }
}
