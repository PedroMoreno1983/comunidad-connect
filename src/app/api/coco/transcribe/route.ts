import { NextResponse } from 'next/server';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { isAiBudgetExceededError } from '@/lib/ai/budget';
import { transcribeAudio } from '@/lib/coco/transcribeAudio';
import { isWav, MAX_VOICE_BYTES, VOICE_SAMPLE_RATE } from '@/lib/coco/voiceRules';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_TRANSCRIPT_CHARS = 4_000;

/** Nota de voz del chat a texto. No guarda el audio ni envía el mensaje. */
export async function POST(request: Request) {
    const limited = await enforceDistributedRateLimit(request, 'coco.transcribe', { limit: 12, windowMs: 60_000 });
    if (limited) return limited;
    const profile = await getAuthenticatedAgentProfile({ personalChat: true });
    if (!profile) return NextResponse.json({ error: 'Inicia sesión para hablarle a CoCo.' }, { status: 401 });
    if (!process.env.GEMINI_API_KEY?.trim()) {
        return NextResponse.json({ error: 'Las notas de voz no están disponibles ahora. Escribe tu mensaje.' }, { status: 503 });
    }
    if (Number(request.headers.get('content-length') || 0) > MAX_VOICE_BYTES) {
        return NextResponse.json({ error: 'La nota de voz es muy larga. Graba hasta 2 minutos.' }, { status: 413 });
    }
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length > MAX_VOICE_BYTES) return NextResponse.json({ error: 'La nota de voz es muy larga. Graba hasta 2 minutos.' }, { status: 413 });
    if (!isWav(bytes)) return NextResponse.json({ error: 'No pude leer la grabación. Inténtalo de nuevo.' }, { status: 400 });
    try {
        const text = await transcribeAudio(bytes, 'audio/wav', {
            communityId: profile.community_id ?? '', userId: profile.id, role: profile.role,
            seconds: bytes.length / (VOICE_SAMPLE_RATE * 2),
        });
        if (!text) return NextResponse.json({ error: 'No pude entender el audio. Inténtalo de nuevo o escribe tu mensaje.' }, { status: 422 });
        return NextResponse.json({ text: text.slice(0, MAX_TRANSCRIPT_CHARS) }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        if (isAiBudgetExceededError(error)) return NextResponse.json({ error: error.reason }, { status: 429 });
        console.error('[CoCo voz] No se pudo transcribir', error instanceof Error ? error.message : error);
        return NextResponse.json({ error: 'No pude transcribir el audio. Inténtalo de nuevo o escribe tu mensaje.' }, { status: 502 });
    }
}
