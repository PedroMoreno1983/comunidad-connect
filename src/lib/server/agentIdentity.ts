import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { UserRole } from '@/lib/types';

export type ServerAgentProfile = {
    id: string;
    name?: string | null;
    email?: string | null;
    role: UserRole;
    unit_id?: string | null;
    community_id?: string | null;
};

export async function getSupabaseUserClient() {
    const cookieStore = await cookies();
    return createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => cookieStore.getAll(),
                setAll: () => {},
            },
        }
    );
}

function normalizeRole(value?: string | null): UserRole {
    return value === 'admin' || value === 'concierge' ? value : 'resident';
}

export async function getAuthenticatedAgentProfile(options?: { personalChat?: boolean }): Promise<ServerAgentProfile | null> {
    const supabaseUser = await getSupabaseUserClient();
    const { data: { user }, error } = await supabaseUser.auth.getUser();
    if (error || !user) return null;

    const { data: profile, error: profileError } = await getSupabaseAdmin()
        .from('profiles')
        .select('id, name, email, role, unit_id, community_id')
        .eq('id', user.id)
        .maybeSingle();

    if (profileError) {
        if (options?.personalChat) console.error('[CoCo] Error al consultar el perfil', profileError.code);
        return null;
    }
    // Algunas cuentas anteriores al alta personal solo existen en Auth.
    // Permitir exclusivamente su chat privado, sin aceptar rol, unidad ni
    // comunidad de los metadatos editables del usuario. Las demás API
    // mantienen el requisito de una fila en profiles.
    if (!profile) {
        if (!options?.personalChat || user.is_anonymous || !user.id) return null;
        return { id: user.id, role: 'resident', community_id: null, unit_id: null };
    }

    return {
        id: String(profile.id),
        name: typeof profile.name === 'string' ? profile.name : null,
        email: typeof profile.email === 'string' ? profile.email : user.email ?? null,
        role: normalizeRole(typeof profile.role === 'string' ? profile.role : null),
        unit_id: typeof profile.unit_id === 'string' ? profile.unit_id : null,
        community_id: typeof profile.community_id === 'string' ? profile.community_id : null,
    };
}

