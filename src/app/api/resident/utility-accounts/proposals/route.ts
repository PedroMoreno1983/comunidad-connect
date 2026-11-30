import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { confirmResidentProposal, discardResidentProposal } from '@/lib/utilities/personalInbox';
import { UtilityAccountError } from '@/lib/utilities/residentAccounts';
import type { ResidentBillProposalConfirm } from '@/lib/types';

export const runtime = 'nodejs';

/**
 * Confirmar o descartar una boleta que llegó al correo personal.
 * Confirmar guarda los datos en la cuenta del titular; no avisa a la administración.
 */

async function owner() {
    const profile = await getAuthenticatedAgentProfile();
    return profile?.id ?? null;
}

function failure(error: unknown) {
    if (error instanceof UtilityAccountError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[utility-proposals]', error);
    return NextResponse.json({ error: 'No se pudo guardar. Intenta de nuevo.' }, { status: 500 });
}

export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'resident.utility_proposals', { limit: 30, windowMs: 60_000 });
    if (limited) return limited;
    const userId = await owner();
    if (!userId) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    try {
        const body = await request.json().catch(() => ({})) as Partial<ResidentBillProposalConfirm> & { id?: string };
        const id = typeof body.id === 'string' ? body.id : '';
        if (!id) throw new UtilityAccountError('Falta la boleta.');
        const account = await confirmResidentProposal(userId, id, {
            provider: String(body.provider || ''),
            customerNumber: String(body.customerNumber || ''),
            amount: body.amount === null || typeof body.amount === 'number' ? body.amount : null,
            dueDate: typeof body.dueDate === 'string' ? body.dueDate : null,
            servicePeriod: typeof body.servicePeriod === 'string' ? body.servicePeriod : null,
            alias: typeof body.alias === 'string' ? body.alias : undefined,
        });
        return NextResponse.json({ account });
    } catch (error) {
        return failure(error);
    }
}

export async function DELETE(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'resident.utility_proposals', { limit: 30, windowMs: 60_000 });
    if (limited) return limited;
    const userId = await owner();
    if (!userId) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    try {
        const id = request.nextUrl.searchParams.get('id') || '';
        if (!id) throw new UtilityAccountError('Falta la boleta.');
        await discardResidentProposal(userId, id);
        return NextResponse.json({ ok: true });
    } catch (error) {
        return failure(error);
    }
}
