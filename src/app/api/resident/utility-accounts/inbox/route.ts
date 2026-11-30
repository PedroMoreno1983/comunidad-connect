import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { UtilityAccountError } from '@/lib/utilities/residentAccounts';
import { listResidentBillInbox, rotateResidentInboxToken } from '@/lib/utilities/personalInbox';
import { inboxAddress } from '@/lib/finance/billsInbox';

export const runtime = 'nodejs';

/**
 * Dirección privada para reenviar boletas y la lista de propuestas pendientes.
 * Solo las ve quien inició sesión: la consulta filtra por su usuario.
 */

async function owner() {
    const profile = await getAuthenticatedAgentProfile();
    return profile?.id ?? null;
}

function failure(error: unknown) {
    if (error instanceof UtilityAccountError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[utility-inbox]', error);
    return NextResponse.json({ error: 'No se pudo completar. Intenta de nuevo.' }, { status: 500 });
}

export async function GET() {
    const userId = await owner();
    if (!userId) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    try {
        return NextResponse.json(await listResidentBillInbox(userId), { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (error) {
        return failure(error);
    }
}

export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'resident.utility_inbox_rotate', { limit: 5, windowMs: 60 * 60_000 });
    if (limited) return limited;
    const userId = await owner();
    if (!userId) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    try {
        const token = await rotateResidentInboxToken(userId);
        return NextResponse.json({ address: inboxAddress(token) }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (error) {
        return failure(error);
    }
}
