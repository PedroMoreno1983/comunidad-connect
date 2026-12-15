import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { marketSnapshot } from '@/lib/health/marketSnapshot';
import {
    buildHealthMarketResponse, parseHealthMarketFilters,
} from '@/lib/health/market';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
export async function GET(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'health.market', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return NextResponse.json({ error: 'Inicia sesión.' }, { status: 401, headers });
    if (profile.role !== 'resident') return NextResponse.json({ error: 'Esta opción está disponible para residentes.' }, { status: 403, headers });
    const filters = parseHealthMarketFilters(request.nextUrl.searchParams);
    if (!filters) return NextResponse.json({ error: 'Revisa los filtros del catálogo.' }, { status: 400, headers });
    try {
        const catalog = await marketSnapshot();
        return NextResponse.json(buildHealthMarketResponse(catalog.plans, catalog.period, filters), { headers });
    } catch {
        console.error('[health-market] unable to load complete market snapshot');
        return NextResponse.json({ error: 'No pudimos cargar el catálogo completo. Vuelve a intentarlo.' }, { status: 503, headers });
    }
}
