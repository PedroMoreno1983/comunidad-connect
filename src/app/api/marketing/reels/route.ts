import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { isPlatformCreatorEmail } from '@/lib/platformAccess';
import { recordOperationEvent } from '@/lib/operations/audit';
import {
    approveMarketingReel,
    createMarketingReel,
    deleteMarketingReel,
    getMarketingReelsDashboard,
    publishMarketingReel,
    renderMarketingReel,
    scheduleMarketingReel,
} from '@/lib/marketing/reelWorkflow';

const DEFAULT_COMMUNITY_ID = '00000000-0000-0000-0000-000000000000';

function cleanText(value: unknown, max = 500) {
    return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export async function GET(req: NextRequest) {
    const limited = await enforceDistributedRateLimit(req, 'marketing.reels.read', { limit: 80, windowMs: 60_000 });
    if (limited) return limited;

    try {
        const profile = await getAuthenticatedAgentProfile();
        if (!profile) return NextResponse.json({ error: 'Perfil no encontrado' }, { status: 403 });
        if (!isPlatformCreatorEmail(profile.email)) {
            return NextResponse.json({ error: 'Solo el creador de la plataforma puede usar Reels Agent.' }, { status: 403 });
        }
        const dashboard = await getMarketingReelsDashboard(profile);
        return NextResponse.json(dashboard);
    } catch (error) {
        console.error('[marketing reels] dashboard load failed', error);
        return NextResponse.json({ error: 'No se pudo cargar marketing.' }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    const limited = await enforceDistributedRateLimit(req, 'marketing.reels', { limit: 20, windowMs: 60_000 });
    if (limited) return limited;

    try {
        const profile = await getAuthenticatedAgentProfile();
        if (!profile) return NextResponse.json({ error: 'Perfil no encontrado' }, { status: 403 });
        if (!isPlatformCreatorEmail(profile.email)) {
            return NextResponse.json({ error: 'Solo el creador de la plataforma puede usar Reels Agent.' }, { status: 403 });
        }

        const rawBody = await req.json();
        const body = rawBody && typeof rawBody === 'object' ? rawBody as Record<string, unknown> : {};
        const action = cleanText(body.action, 40) || 'generate';
        const reelId = cleanText(body.reelId, 80);
        let reel;

        if (action === 'generate') {
            reel = await createMarketingReel(profile, body);
        } else if (action === 'approve') {
            if (!reelId) throw new Error('Falta reelId.');
            reel = await approveMarketingReel(profile, reelId);
        } else if (action === 'render') {
            if (!reelId) throw new Error('Falta reelId.');
            reel = await renderMarketingReel(profile, reelId);
        } else if (action === 'schedule') {
            if (!reelId) throw new Error('Falta reelId.');
            reel = await scheduleMarketingReel(profile, reelId, cleanText(body.scheduledAt, 80));
        } else if (action === 'publish') {
            if (!reelId) throw new Error('Falta reelId.');
            reel = await publishMarketingReel(profile, reelId);
        } else if (action === 'delete') {
            if (!reelId) throw new Error('Falta reelId.');
            reel = await deleteMarketingReel(profile, reelId);
        } else {
            throw new Error('Accion de marketing no soportada.');
        }

        await recordOperationEvent({
            communityId: profile.community_id || DEFAULT_COMMUNITY_ID,
            actorId: profile.id,
            actorRole: profile.role,
            action: `marketing.reel.${action}`,
            entityType: 'marketing_reel',
            entityId: reel.id,
            severity: reel.status === 'blocked' || reel.status === 'failed' ? 'warning' : 'info',
            status: reel.status === 'blocked' || reel.status === 'failed' ? 'blocked' : 'success',
            summary: `Reel ${action}: ${reel.title}`,
            metadata: {
                status: reel.status,
                featureFocus: reel.featureFocus,
                audience: reel.audience,
                tone: reel.tone,
                failureReason: reel.failureReason || null,
            },
        });

        const dashboard = await getMarketingReelsDashboard(profile);
        return NextResponse.json({ reel, ...dashboard });
    } catch (error) {
        console.error('[marketing reels] generation failed', error);
        return NextResponse.json({ error: 'No se pudo generar el reel.' }, { status: 500 });
    }
}
