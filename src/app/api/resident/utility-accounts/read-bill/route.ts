import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { IMAGE_LIMIT, PersonalBillReadError, readPersonalBillFile } from '@/lib/utilities/personalBillRead';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Lee una boleta personal (PDF con texto, PDF escaneado o foto) y devuelve
 * los datos para que el titular los confirme. No guarda nada.
 */
export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'resident.utility_bill_read', { limit: 10, windowMs: 60_000 });
    if (limited) return limited;
    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return NextResponse.json({ error: 'Inicia sesión para leer tu boleta.' }, { status: 401 });
    if (Number(request.headers.get('content-length')) > IMAGE_LIMIT + 65_536) {
        return NextResponse.json({ error: 'El archivo debe pesar hasta 4 MB (un PDF, hasta 3 MB).' }, { status: 413 });
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size === 0) {
        return NextResponse.json({ error: 'Selecciona un PDF o una foto de la boleta.' }, { status: 400 });
    }
    try {
        const bill = await readPersonalBillFile(file, {
            userId: profile.id, communityId: profile.community_id ?? null, role: profile.role,
        }, { allowVision: form?.get('allowVision') === 'true' });
        return NextResponse.json(bill, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (error) {
        if (error instanceof PersonalBillReadError) {
            return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        console.error('[utility-bill] unexpected reader error');
        return NextResponse.json({ error: 'No pude leer la boleta. Intenta de nuevo.' }, { status: 500 });
    }
}
