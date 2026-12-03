import type { NextRequest } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import {
    listPersonalTechnicianJobs, personalTechnicianBody, personalTechnicianDecision, personalTechnicianFailure,
    personalTechnicianReply, personalTechnicianUser, requestPersonalTechnician,
} from '@/lib/services/personalTechnicianJobs';

export async function GET() {
    try {
        const user = await personalTechnicianUser();
        return personalTechnicianReply({ jobs: await listPersonalTechnicianJobs(user.id) });
    } catch (error) { return personalTechnicianFailure(error); }
}

export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'personal_technician_jobs.write', { limit: 10, windowMs: 60_000 });
    if (limited) return limited;
    try {
        const user = await personalTechnicianUser();
        const job = await requestPersonalTechnician(user.id, Boolean(user.email_confirmed_at), await personalTechnicianBody(request));
        return personalTechnicianReply({ job }, 201);
    } catch (error) { return personalTechnicianFailure(error); }
}

export async function PATCH(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'personal_technician_jobs.write', { limit: 10, windowMs: 60_000 });
    if (limited) return limited;
    try {
        const user = await personalTechnicianUser();
        return personalTechnicianReply({ job: await personalTechnicianDecision(user.id, await personalTechnicianBody(request)) });
    } catch (error) { return personalTechnicianFailure(error); }
}
