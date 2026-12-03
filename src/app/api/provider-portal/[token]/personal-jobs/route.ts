import type { NextRequest } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { ProviderPortalError, resolvePortalProvider } from '@/lib/services/providerPortal';
import {
    personalTechnicianBody, personalTechnicianFailure, personalTechnicianInbox, personalTechnicianReply,
    personalTechnicianReplyFromProvider,
} from '@/lib/services/personalTechnicianJobs';

export const runtime = 'nodejs';

async function providerOf(params: Promise<{ token: string }>) {
    const { token } = await params;
    const provider = await resolvePortalProvider(token);
    if (provider.communityId !== null) throw new ProviderPortalError('Este portal no recibe solicitudes personales.', 404);
    return provider.providerId;
}

function failure(error: unknown) {
    return error instanceof ProviderPortalError
        ? personalTechnicianReply({ error: error.message }, error.status)
        : personalTechnicianFailure(error);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
    const limited = await enforceDistributedRateLimit(request, 'provider_portal.read', { limit: 60, windowMs: 60_000 });
    if (limited) return limited;
    try {
        return personalTechnicianReply(await personalTechnicianInbox(await providerOf(params)));
    } catch (error) { return failure(error); }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
    const limited = await enforceDistributedRateLimit(request, 'provider_portal.write', { limit: 20, windowMs: 60_000 });
    if (limited) return limited;
    try {
        return personalTechnicianReply(await personalTechnicianReplyFromProvider(await providerOf(params), await personalTechnicianBody(request)));
    } catch (error) { return failure(error); }
}
