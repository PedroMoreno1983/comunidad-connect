import { NextResponse } from 'next/server';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';

export const runtime = 'nodejs';

/**
 * Si hay otros residentes en la comunidad de quien consulta (solo el dato,
 * sin nombres). Lo usa el menú: arrendar estacionamientos entre vecinos no
 * tiene sentido con un solo residente. Se cuenta en el servidor porque la
 * política de perfiles no deja a un residente ver a los demás.
 */
export async function GET() {
    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    if (!profile.community_id) return NextResponse.json({ hasOtherResidents: false }, { headers: { 'Cache-Control': 'private, no-store' } });
    const { count, error } = await getSupabaseAdmin().from('profiles')
        .select('id', { count: 'exact', head: true })
        .eq('community_id', profile.community_id)
        .eq('role', 'resident');
    if (error) return NextResponse.json({ error: 'No se pudo contar.' }, { status: 500 });
    return NextResponse.json({ hasOtherResidents: (count ?? 0) > 1 }, { headers: { 'Cache-Control': 'private, no-store' } });
}
