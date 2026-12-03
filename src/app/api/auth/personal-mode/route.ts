import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { PRIVACY_POLICY_VERSION, TERMS_VERSION } from '@/lib/privacy';
import { logApiError } from '@/lib/observability/logger';

export const runtime = 'nodejs';

/**
 * «Seguir sin comunidad» en /bienvenida: quien entró con Google y no vive en
 * un edificio con Convive (o no quiere vincularlo ahora) queda con cuenta
 * personal. Guarda los consentimientos y marca `personal_signup` en
 * app_metadata, igual que el registro personal por correo; el proxy deja de
 * llevarlo a /bienvenida. Puede vincular su comunidad después.
 */
export async function POST(req: NextRequest) {
    const limited = await enforceDistributedRateLimit(req, 'auth.personal_mode', { limit: 10, windowMs: 15 * 60_000 });
    if (limited) return limited;
    try {
        const supabase = await createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return NextResponse.json({ error: 'Inicia sesión primero.' }, { status: 401 });

        const body = await req.json().catch(() => ({})) as Record<string, unknown>;
        if (body.acceptTerms !== true || body.acceptPrivacy !== true) {
            return NextResponse.json({ error: 'Debes aceptar los términos y confirmar que leíste la política de privacidad.' }, { status: 400 });
        }

        const admin = getSupabaseAdmin();
        const { data: profile, error: profileError } = await admin.from('profiles').select('community_id').eq('id', user.id).maybeSingle();
        if (profileError) throw profileError;
        if (profile?.community_id) return NextResponse.json({ error: 'Tu cuenta ya tiene un edificio.' }, { status: 409 });

        const consent = (consentType: 'terms' | 'privacy_notice', version: string) => ({
            user_id: user.id, community_id: null, consent_type: consentType, action: 'granted', policy_version: version,
            channel: 'signup', subject_email: user.email ?? null, evidence: { explicit_checkbox: true, personal_mode: true },
        });
        const { error: consentError } = await admin.from('privacy_consent_events').insert([
            consent('terms', TERMS_VERSION), consent('privacy_notice', PRIVACY_POLICY_VERSION),
        ]);
        if (consentError) throw consentError;

        const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
            app_metadata: { ...(user.app_metadata ?? {}), personal_signup: true },
        });
        if (updateError) throw updateError;
        return NextResponse.json({ ok: true });
    } catch (error) {
        logApiError(req, '/api/auth/personal-mode', error);
        return NextResponse.json({ error: 'No pudimos continuar. Intenta de nuevo.' }, { status: 500 });
    }
}
