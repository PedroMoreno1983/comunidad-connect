import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { HealthAdvisorError, buildHealthAdvice, validateAdvisorInput } from '@/lib/health/advisor';

export const runtime = 'nodejs';

/**
 * Compara el plan de salud de la persona con los planes en venta, Fonasa y
 * Fonasa más un seguro. Solo lee datos públicos: no guarda lo que se envía.
 */
export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'health.advice', { limit: 20, windowMs: 60_000 });
    if (limited) return limited;
    if (!await getAuthenticatedAgentProfile()) return NextResponse.json({ error: 'Inicia sesión para comparar planes.' }, { status: 401 });
    try {
        const input = validateAdvisorInput(await request.json().catch(() => ({})));
        return NextResponse.json(await buildHealthAdvice(input), { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (error) {
        if (error instanceof HealthAdvisorError) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('[health-advice]', error);
        return NextResponse.json({ error: 'No pudimos comparar los planes. Intenta de nuevo.' }, { status: 500 });
    }
}
