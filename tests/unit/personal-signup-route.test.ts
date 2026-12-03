import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
    rpc: vi.fn(),
    create: vi.fn(),
    resend: vi.fn(),
    upsert: vi.fn(),
    insert: vi.fn(),
    community: vi.fn(),
}));

vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({
        rpc: mocks.rpc,
        auth: { admin: { createUser: mocks.create }, resend: mocks.resend },
        from: (table: string) => {
            if (table === 'profiles') return { upsert: mocks.upsert };
            if (table === 'privacy_consent_events') return { insert: mocks.insert };
            if (table === 'communities') {
                return { select: () => ({ or: () => ({ limit: mocks.community }) }) };
            }
            throw new Error('Unexpected table: ' + table);
        },
    }),
}));
vi.mock('@/lib/security/rateLimit', () => ({ enforceDistributedRateLimit: async () => null }));
vi.mock('@/lib/email', () => ({ sendWelcomeEmail: vi.fn() }));
vi.mock('@/lib/onboarding/residentBuilding', () => ({}));
vi.mock('@/lib/onboarding/neighborBuildings', () => ({}));
vi.mock('@/lib/onboarding/neighborInvites', () => ({}));
vi.mock('@/lib/units/resolveCommunityUnit', () => ({}));
vi.mock('@/lib/observability/logger', () => ({ logger: { warn: vi.fn() }, resolveRequestId: vi.fn(), logApiError: vi.fn() }));

import { POST } from '@/app/api/auth/signup/route';

const permittedEmail = 'qa+personal@example.test';
const vToken = '11111111-1111-4111-8111-111111111111';

function submit(input: Record<string, unknown> = {}) {
    return POST(new NextRequest('https://example.test/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
            fullName: 'QA Personal', email: permittedEmail, password: 'LocalTestingPassword',
            signupMode: 'personal', acceptTerms: true, acceptPrivacy: true, ...input,
        }),
    }));
}

describe('personal email signup', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.rpc.mockResolvedValue({ data: vToken, error: null });
        mocks.create.mockResolvedValue({ data: { user: { id: 'new-user' } }, error: null });
        mocks.upsert.mockResolvedValue({ error: null });
        mocks.insert.mockResolvedValue({ error: null });
        mocks.resend.mockResolvedValue({ error: null });
        mocks.community.mockResolvedValue({ data: [], error: null });
    });

    it('issues a server permit and creates a personal, unconfirmed user even if community fields are sent', async () => {
        const response = await submit({ accessCode: 'ADMIN123', departmentNumber: '123', convive_personal_permit: 'ignored' });
        expect(response.ok).toBe(true);
        expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('issue_personal_signup_permit', { p_email: permittedEmail });
        expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.create.mock.invocationCallOrder[0]);
        expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
            email: permittedEmail, email_confirm: false,
            user_metadata: { name: 'QA Personal', invite_code: undefined, department_number: undefined, convive_personal_permit: vToken },
        }));
        expect(mocks.community).not.toHaveBeenCalled();
        expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
            community_id: null, role: 'resident', unit_id: null, residence_verified: false,
        }), { onConflict: 'id' });
        expect(mocks.resend).toHaveBeenCalledWith(expect.objectContaining({ type: 'signup', email: permittedEmail }));
        const json = await response.json();
        expect(json).toMatchObject({ requiresEmailConfirmation: true, confirmationEmailSent: true });
        expect(JSON.stringify(json)).not.toContain(vToken);
    });

    it('does not try to create a user if the private permit is unavailable', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'unavailable' } });
        expect((await submit()).status).toBe(503);
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.resend).not.toHaveBeenCalled();
    });

    it.each([[{}, 400], [{ accessCode: 'INVALID' }, 403]])('keeps the invitation requirement in community mode', async (fields, status) => {
        expect((await submit({ signupMode: 'code', ...fields })).status).toBe(status);
        expect(mocks.rpc).not.toHaveBeenCalled();
        expect(mocks.create).not.toHaveBeenCalled();
    });
});
