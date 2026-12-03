import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { searchHealthPlans } from '@/lib/health/advisor';

export const runtime = 'nodejs';

/** Busca un plan de isapre por código o nombre (el que sale en la cartola). */
export async function GET(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'health.plans', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    if (!await getAuthenticatedAgentProfile()) return NextResponse.json({ error: 'Inicia sesión.' }, { status: 401 });
    const query = request.nextUrl.searchParams.get('q') ?? '';
    const isapre = Number(request.nextUrl.searchParams.get('isapre')) || undefined;
    try {
        return NextResponse.json({ plans: await searchHealthPlans(query, isapre) });
    } catch (error) {
        console.error('[health-plans]', error);
        return NextResponse.json({ error: 'No pudimos buscar planes.' }, { status: 500 });
    }
}
