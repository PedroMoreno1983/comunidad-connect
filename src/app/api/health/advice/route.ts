import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { HealthAdvisorError, buildHealthAdvice, validateAdvisorInput } from '@/lib/health/advisor';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

/**
 * Compara el plan de salud de la persona con los planes en venta, Fonasa y
 * Fonasa más un seguro. Solo lee datos públicos: no guarda lo que se envía.
 */
export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'health.advice', { limit: 20, windowMs: 60_000 });
    if (limited) return limited;
    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return NextResponse.json({ error: 'Inicia sesión para comparar planes.' }, { status: 401, headers });
    if (profile.role !== 'resident') return NextResponse.json({ error: 'Esta opción está disponible para residentes.' }, { status: 403, headers });
    try {
        const input = validateAdvisorInput(await request.json().catch(() => ({})));
        return NextResponse.json(await buildHealthAdvice(input), { headers });
    } catch (error) {
        if (error instanceof HealthAdvisorError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
        console.error('[health-advice] catalog or calculation failed');
        return NextResponse.json({ error: 'No pudimos comparar los planes. Intenta de nuevo.' }, { status: 500, headers });
    }
}
