import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { sendWelcomeEmail } from '@/lib/email';
import type { UserRole } from '@/lib/types';
import { logApiError, logger, resolveRequestId } from '@/lib/observability/logger';
import { PUBLIC_SITE_URL } from '@/lib/config';
import { PRIVACY_POLICY_VERSION, TERMS_VERSION } from '@/lib/privacy';
import { findOrCreateCommunityUnit } from '@/lib/units/resolveCommunityUnit';
import { createUnmanagedCommunity, findBuildingForAddress, parseBuildingAddress } from '@/lib/onboarding/residentBuilding';
import { noteResidentThreshold } from '@/lib/onboarding/neighborBuildings';
import { recordInviteUse, resolveInvite } from '@/lib/onboarding/neighborInvites';

function cleanText(value: unknown, max: number) {
    return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function isEmail(value: string) {
    return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value);
}

function roleForCode(
    community: { resident_code?: string | null; concierge_code?: string | null; admin_code?: string | null },
    code: string,
): UserRole | null {
    if (community.resident_code === code) return 'resident';
    if (community.concierge_code === code) return 'concierge';
    if (community.admin_code === code) return 'admin';
    return null;
}

function isExistingUserError(error: unknown) {
    const message = error instanceof Error
        ? error.message.toLowerCase()
        : typeof error === 'object' && error && 'message' in error
            ? String(error.message).toLowerCase()
            : '';
    return message.includes('already') || message.includes('registered') || message.includes('exists');
}

async function findSignupCommunity(admin: ReturnType<typeof getSupabaseAdmin>, accessCode: string) {
    const { data, error } = await admin
        .from('communities')
        .select('id,name,managed,resident_code,concierge_code,admin_code')
        .or(`resident_code.eq.${accessCode},concierge_code.eq.${accessCode},admin_code.eq.${accessCode}`)
        .limit(1);
    if (error) throw error;
    return data?.[0] ?? null;
}

export async function POST(req: NextRequest) {
    const limited = await enforceDistributedRateLimit(req, 'auth.signup', { limit: 5, windowMs: 15 * 60_000 });
    if (limited) return limited;

    try {
        const body = await req.json().catch(() => ({})) as Record<string, unknown>;
        const fullName = cleanText(body.fullName, 140);
        const email = cleanText(body.email, 180).toLowerCase();
        const password = cleanText(body.password, 200);
        // Entrada por residente: sin código, con la dirección del edificio
        // (docs/comercial/entrada-por-residente.md).
        const byAddress = body.signupMode === 'address';
        // Invitación de un vecino (/unirse/<código>): el enlace ya trae el edificio.
        const byInvite = body.signupMode === 'invite';
        const personal = body.signupMode === 'personal';
        const inviteCode = cleanText(body.inviteCode, 16).toUpperCase();
        let accessCode = cleanText(body.accessCode, 40).toUpperCase();
        const departmentNumber = personal ? '' : cleanText(body.departmentNumber, 40);
        const buildingName = cleanText(body.buildingName, 120);
        const acceptTerms = body.acceptTerms === true;
        const acceptPrivacy = body.acceptPrivacy === true;
        const whatsappOptIn = !personal && body.whatsappOptIn === true;

        if (!fullName) return NextResponse.json({ error: 'Ingresa tu nombre.' }, { status: 400 });
        if (!isEmail(email)) return NextResponse.json({ error: 'Email inválido.' }, { status: 400 });
        if (password.length < 8) return NextResponse.json({ error: 'La contraseña debe tener al menos 8 caracteres.' }, { status: 400 });
        if (!personal && !byAddress && !byInvite && !/^[A-Z0-9_-]{4,40}$/.test(accessCode)) {
            return NextResponse.json({ error: 'Código de invitación inválido.' }, { status: 400 });
        }

        if (!acceptTerms || !acceptPrivacy) {
            return NextResponse.json({ error: 'Debes aceptar los términos y confirmar que leíste la política de privacidad.' }, { status: 400 });
        }

        const admin = getSupabaseAdmin();
        let createdCommunity = false;
        let invite: Awaited<ReturnType<typeof resolveInvite>> = null;
        if (byInvite) {
            invite = await resolveInvite(inviteCode);
            if (!invite) return NextResponse.json({ error: 'Esta invitación ya no es válida. Pide a tu vecino que te la mande de nuevo.', code: 'INVITE_INVALID' }, { status: 400 });
            if (!departmentNumber) return NextResponse.json({ error: 'Ingresa tu departamento o unidad.' }, { status: 400 });
            accessCode = invite.community.residentCode.toUpperCase();
        }
        if (byAddress) {
            const address = parseBuildingAddress(body.address);
            if (!address) return NextResponse.json({ error: 'Elige la dirección de tu edificio de la lista.' }, { status: 400 });
            if (!departmentNumber) return NextResponse.json({ error: 'Ingresa tu departamento o unidad.' }, { status: 400 });
            let building = await findBuildingForAddress(admin, address);
            if (building?.managed) {
                // El edificio ya contrató: se entra con el código de la administración.
                return NextResponse.json({
                    error: `${building.name} ya usa Convive. Pide el código de residentes a tu administración.`,
                    code: 'BUILDING_MANAGED',
                }, { status: 409 });
            }
            if (!building) {
                if (buildingName.length < 3) {
                    return NextResponse.json({ error: 'Tu edificio todavía no está en Convive: escribe su nombre para crearlo.', code: 'BUILDING_NAME_REQUIRED' }, { status: 400 });
                }
                building = await createUnmanagedCommunity(admin, buildingName, address);
                createdCommunity = true;
            }
            // El trigger handle_new_user crea el perfil y la unidad a partir del
            // código; el de la comunidad sin administrar no se muestra a nadie.
            accessCode = building.residentCode.toUpperCase();
        }

        const community = personal ? null : await findSignupCommunity(admin, accessCode);
        const resolvedRole = personal ? 'resident' : community ? roleForCode(community, accessCode) : null;
        const communityId = community?.id ?? null;
        if (!resolvedRole) {
            return NextResponse.json({ error: 'El código de invitación no es válido.' }, { status: 403 });
        }
        // En una comunidad sin administrar solo hay residentes, sin validar.
        const communityManaged = community !== null && community.managed !== false;
        if (!communityManaged && resolvedRole !== 'resident') {
            return NextResponse.json({ error: 'El código de invitación no es válido.' }, { status: 403 });
        }
        if (!personal && resolvedRole === 'resident' && !departmentNumber) {
            return NextResponse.json({ error: 'Ingresa tu departamento o unidad.' }, { status: 400 });
        }

        let personalPermit: string | undefined;
        if (personal) {
            const { data, error } = await admin.rpc('issue_personal_signup_permit', { p_email: email });
            if (error || typeof data !== 'string') {
                logger.warn('auth.signup_personal_permit_failed', {
                    requestId: resolveRequestId(req),
                    code: error?.code,
                });
                return NextResponse.json({ error: 'No pudimos habilitar el registro personal. Intenta nuevamente.' }, { status: 503 });
            }
            personalPermit = data;
        }

        const { data: created, error: createError } = await admin.auth.admin.createUser({
            email,
            password,
            email_confirm: false,
            user_metadata: {
                name: fullName,
                convive_personal_permit: personalPermit,
                invite_code: personal ? undefined : accessCode,
                department_number: departmentNumber && resolvedRole === 'resident' && !(byInvite && communityManaged) ? departmentNumber : undefined,
            },
        });
        if (createError) {
            // No queda un edificio vacío creado por un registro que no prosperó.
            if (createdCommunity && communityId) await admin.from('communities').delete().eq('id', communityId).eq('managed', false);
            const status = isExistingUserError(createError) ? 409 : 400;
            return NextResponse.json({
                error: status === 409 ? 'Este correo ya tiene una cuenta.' : 'No se pudo crear la cuenta.',
            }, { status });
        }

        const userId = created.user?.id;
        if (!userId) throw new Error('No se pudo crear el usuario.');

        let unitId: string | null = null;
        if (communityId && resolvedRole === 'resident' && departmentNumber && !(byInvite && communityManaged)) {
            unitId = await findOrCreateCommunityUnit(admin, communityId, departmentNumber);
        }

        const { error: profileError } = await admin.from('profiles').upsert({
            id: userId,
            email,
            name: fullName,
            full_name: fullName,
            role: resolvedRole,
            community_id: communityId,
            department_number: resolvedRole === 'resident' ? departmentNumber || null : null,
            unit_id: unitId,
            whatsapp_enabled: whatsappOptIn,
            // Por invitación de un vecino nunca queda validado: lo confirma la administración.
            residence_verified: communityManaged && !byInvite,
            invited_by: invite?.inviterId ?? null,
        }, { onConflict: 'id' });
        if (profileError) {
            await admin.auth.admin.deleteUser(userId);
            throw profileError;
        }
        if (createdCommunity && communityId) {
            await admin.from('communities').update({ created_by_resident: userId }).eq('id', communityId);
        }
        if (invite) await recordInviteUse(invite.code, invite.uses).catch(() => undefined);
        // Con 5 y 10 vecinos sin administración, el equipo comercial se entera.
        if (community && !communityManaged) {
            await noteResidentThreshold(community.id, String(community.name)).catch(error => logger.warn('auth.signup_threshold_note_failed', { error }));
        }

        const consentEvents = [
            {
                user_id: userId,
                community_id: communityId,
                consent_type: 'terms',
                action: 'granted',
                policy_version: TERMS_VERSION,
                channel: 'signup',
                subject_email: email,
                evidence: { explicit_checkbox: true },
            },
            {
                user_id: userId,
                community_id: communityId,
                consent_type: 'privacy_notice',
                action: 'granted',
                policy_version: PRIVACY_POLICY_VERSION,
                channel: 'signup',
                subject_email: email,
                evidence: { explicit_checkbox: true },
            },
            ...(whatsappOptIn ? [{
                user_id: userId,
                community_id: communityId,
                consent_type: 'whatsapp',
                action: 'granted',
                policy_version: PRIVACY_POLICY_VERSION,
                channel: 'signup',
                subject_email: email,
                evidence: { explicit_checkbox: true },
            }] : []),
        ];
        const { error: consentError } = await admin.from('privacy_consent_events').insert(consentEvents);
        if (consentError) {
            await admin.auth.admin.deleteUser(userId);
            throw consentError;
        }

        // El envío del correo NO es parte de la creación de la cuenta. Antes un
        // fallo aquí borraba el usuario, con su perfil, su unidad y sus
        // consentimientos ya creados correctamente, y el residente veía el mismo
        // "No se pudo crear la cuenta" que produce un código inválido. Basta con
        // topar el rate limit de Supabase (over_email_send_rate_limit) para
        // perder un registro válido, y al reintentar se vuelve a topar.
        // La cuenta se conserva y el correo se reintenta desde el login.
        const { error: confirmationError } = await admin.auth.resend({
            type: 'signup',
            email,
            options: { emailRedirectTo: `${PUBLIC_SITE_URL}/login?confirmed=1` },
        });
        if (confirmationError) {
            logger.warn('auth.signup_confirmation_email_failed', {
                requestId: resolveRequestId(req),
                error: confirmationError,
            });
        }

        if (community) await sendWelcomeEmail({
            to: email,
            residentName: fullName,
            unitName: departmentNumber ? `Depto ${departmentNumber}` : resolvedRole === 'admin' ? 'Administración' : 'Conserjería',
            condoName: community.name || 'Convive Connect',
            // Este correo sale junto al de verificación: sin confirmar, el
            // residente todavía no puede iniciar sesión.
            requiresConfirmation: true,
        }).catch(error => logger.warn('auth.signup_welcome_email_failed', {
            requestId: resolveRequestId(req),
            error,
        }));

        return NextResponse.json({
            ok: true,
            role: resolvedRole,
            communityManaged,
            communityCreated: createdCommunity,
            requiresEmailConfirmation: true,
            confirmationEmailSent: !confirmationError,
        });
    } catch (error) {
        logApiError(req, '/api/auth/signup', error);
        return NextResponse.json({ error: 'No se pudo crear la cuenta.' }, { status: 500 });
    }
}
