import { NextRequest, NextResponse } from 'next/server';
import { getWebChatProfile } from '@/lib/coco/webChatProfile';
import { saveTurnFeedback } from '@/lib/coco/turnOutcomes';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

const OUTCOME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "¿Te sirvió?" bajo una respuesta de CoCo: { outcomeId, helpful }. */
export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'coco.feedback', { limit: 30, windowMs: 60_000 });
    if (limited) return limited;
    const profile = await getWebChatProfile();
    if (!profile) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    const body = await request.json().catch(() => null) as { outcomeId?: unknown; helpful?: unknown } | null;
    if (typeof body?.outcomeId !== 'string' || !OUTCOME_ID.test(body.outcomeId) || typeof body.helpful !== 'boolean') {
        return NextResponse.json({ error: 'Respuesta no válida.' }, { status: 400 });
    }
    try {
        const saved = await saveTurnFeedback(profile.id, body.outcomeId, body.helpful);
        return saved
            ? NextResponse.json({ ok: true })
            : NextResponse.json({ error: 'No encontré esa respuesta.' }, { status: 404 });
    } catch (error) {
        console.error('[coco feedback]', error instanceof Error ? error.message : error);
        return NextResponse.json({ error: 'No se pudo guardar.' }, { status: 500 });
    }
}
