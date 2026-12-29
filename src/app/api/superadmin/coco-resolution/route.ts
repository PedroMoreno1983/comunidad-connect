import { NextRequest, NextResponse } from 'next/server';
import { getResolutionReport } from '@/lib/coco/turnOutcomes';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { requireSuperAdmin } from '@/lib/security/superadminAuth';

export const runtime = 'nodejs';

/** Cuántas consultas resuelve CoCo, en conjunto. Sin textos ni nombres. */
export async function GET(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'superadmin.coco-resolution', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    const auth = await requireSuperAdmin();
    if (auth.error) return auth.error;
    try {
        return NextResponse.json({ report: await getResolutionReport(30) }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        console.error('[superadmin coco-resolution]', error instanceof Error ? error.message : error);
        return NextResponse.json({ error: 'No se pudo calcular la resolución de CoCo.' }, { status: 500 });
    }
}
