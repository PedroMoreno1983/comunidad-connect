import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { searchHealthPlans } from '@/lib/health/advisor';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

/** Busca un plan de isapre por código o nombre (el que sale en la cartola). */
export async function GET(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'health.plans', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return NextResponse.json({ error: 'Inicia sesión.' }, { status: 401, headers });
    if (profile.role !== 'resident') return NextResponse.json({ error: 'Esta opción está disponible para residentes.' }, { status: 403, headers });
    const query = request.nextUrl.searchParams.get('q') ?? '';
    const isapre = Number(request.nextUrl.searchParams.get('isapre')) || undefined;
    try {
        return NextResponse.json({ plans: await searchHealthPlans(query, isapre) }, { headers });
    } catch {
        console.error('[health-plans] catalog search failed');
        return NextResponse.json({ error: 'No pudimos buscar planes.' }, { status: 500, headers });
    }
}
