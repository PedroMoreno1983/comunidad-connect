import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { todayInChile } from '@/lib/finance/chileDates';
import { sendComebackEmail } from '@/lib/email';
import { daysBetween } from '@/lib/utilities/providers';
import type { ComebackCandidate, ComebackEmailPlan } from '@/lib/types';

/**
 * Días después del registro en que se manda el correo. Son dos para que un día
 * sin cron no deje a nadie fuera; el registro en app_metadata evita el doble envío.
 */
const COMEBACK_DAYS = [2, 3] as const;

/** Marca en app_metadata del usuario: el correo de regreso ya salió. */
export const COMEBACK_FLAG = 'comeback_email_at';

/**
 * A quién se le manda el correo de regreso y con qué. Solo a quien se registró
 * hace 2 o 3 días, confirmó su correo y no volvió a entrar después del día del
 * registro. Cada persona lo recibe una vez y con una sola cosa útil.
 */
export function planComebackEmails(candidates: ComebackCandidate[], today: string): ComebackEmailPlan[] {
    return candidates.flatMap(candidate => {
        if (candidate.alreadySent || !candidate.email || !candidate.emailConfirmed) return [];
        if (candidate.role !== 'resident' && candidate.role !== 'admin') return [];
        const signupDay = todayInChile(new Date(candidate.createdAt));
        if (!(COMEBACK_DAYS as readonly number[]).includes(daysBetween(signupDay, today))) return [];
        const lastSeenDay = candidate.lastSignInAt ? todayInChile(new Date(candidate.lastSignInAt)) : signupDay;
        if (lastSeenDay > signupDay) return [];

        const variant: ComebackEmailPlan['variant'] = candidate.role === 'admin' && candidate.residentCode
            ? 'invite'
            : candidate.utilityAccounts === 0 ? 'accounts' : 'supermarket';
        return [{
            userId: candidate.userId, email: candidate.email, name: candidate.name, variant,
            residentCode: variant === 'invite' ? candidate.residentCode : null,
            communityName: candidate.communityName,
        }];
    });
}

type AuthUser = {
    id: string; email?: string | null; created_at: string; last_sign_in_at?: string | null;
    email_confirmed_at?: string | null; app_metadata?: Record<string, unknown>;
};
type ProfileRow = {
    id: string; role: string; full_name: string | null; community_id: string | null;
    communities: { name: string | null; resident_code: string | null; managed: boolean | null }
        | { name: string | null; resident_code: string | null; managed: boolean | null }[] | null;
};

/** Cron diario: manda el correo de regreso a quien se registró y no volvió. */
export async function sendComebackEmails(now = new Date()) {
    const admin = getSupabaseAdmin();
    const today = todayInChile(now);
    // Margen de un día extra hacia atrás por la diferencia de zona horaria.
    const oldest = new Date(now.getTime() - 5 * 86_400_000).toISOString();

    const users: AuthUser[] = [];
    for (let page = 1; page <= 50; page += 1) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw error;
        const batch = (data?.users ?? []) as AuthUser[];
        users.push(...batch.filter(user => user.created_at >= oldest));
        if (batch.length < 200) break;
    }
    if (!users.length) return { today, candidates: 0, emailed: 0 };

    const ids = users.map(user => user.id);
    const [{ data: profiles, error: profileError }, { data: accounts, error: accountError }] = await Promise.all([
        admin.from('profiles').select('id, role, full_name, community_id, communities!profiles_community_id_fkey(name, resident_code, managed)').in('id', ids),
        admin.from('resident_utility_accounts').select('user_id').in('user_id', ids),
    ]);
    if (profileError) throw profileError;
    if (accountError) throw accountError;

    const profileById = new Map(((profiles ?? []) as unknown as ProfileRow[]).map(row => [row.id, row]));
    const accountCount = new Map<string, number>();
    for (const row of (accounts ?? []) as { user_id: string }[]) accountCount.set(row.user_id, (accountCount.get(row.user_id) ?? 0) + 1);

    const candidates: ComebackCandidate[] = users.flatMap(user => {
        const profile = profileById.get(user.id);
        if (!profile) return [];
        const community = Array.isArray(profile.communities) ? profile.communities[0] : profile.communities;
        return [{
            userId: user.id, email: user.email ?? null, name: profile.full_name, role: profile.role,
            createdAt: user.created_at, lastSignInAt: user.last_sign_in_at ?? null,
            emailConfirmed: Boolean(user.email_confirmed_at), alreadySent: Boolean(user.app_metadata?.[COMEBACK_FLAG]),
            utilityAccounts: accountCount.get(user.id) ?? 0,
            // Solo la administración de un edificio administrado reparte el código de residentes.
            residentCode: community?.managed ? community.resident_code ?? null : null,
            communityName: community?.name ?? null,
        }];
    });

    let emailed = 0;
    for (const plan of planComebackEmails(candidates, today)) {
        const { error: sendError } = await sendComebackEmail(plan);
        if (sendError) {
            console.warn('[comeback] correo no enviado', { user: plan.userId, error: sendError.message });
            continue;
        }
        const user = users.find(item => item.id === plan.userId);
        const { error: flagError } = await admin.auth.admin.updateUserById(plan.userId, {
            app_metadata: { ...(user?.app_metadata ?? {}), [COMEBACK_FLAG]: now.toISOString() },
        });
        if (flagError) console.warn('[comeback] no se marcó el envío', { user: plan.userId, error: flagError.message });
        emailed += 1;
    }
    return { today, candidates: candidates.length, emailed };
}
