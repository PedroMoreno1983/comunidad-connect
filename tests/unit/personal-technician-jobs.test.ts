import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { createPgliteSupabase } from '../fixtures/supabasePglite';
import { hashSecret } from '@/lib/security/apiKeys';

const state = vi.hoisted(() => ({ admin: null as unknown, user: null as { id: string; email_confirmed_at?: string } | null }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }) }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => state.admin,
    supabaseAdmin: new Proxy({}, { get: (_target, property) => (state.admin as Record<string | symbol, unknown>)[property] }),
}));
vi.mock('@/lib/security/rateLimit', () => ({ enforceDistributedRateLimit: async () => null }));
vi.mock('@/lib/email', () => ({ sendProviderRequestEmail: vi.fn() }));

import * as resident from '@/app/api/personal-technician-jobs/route';
import * as tech from '@/app/api/provider-portal/[token]/personal-jobs/route';
import { isPersonalDashboardPath } from '@/lib/roleAccess';

const client = '00000000-0000-4000-8000-000000000001';
const outsider = '00000000-0000-4000-8000-000000000002';
const member = '00000000-0000-4000-8000-000000000003';
const firstProvider = '00000000-0000-4000-8000-000000000101';
const unverified = '00000000-0000-4000-8000-000000000102';
const privateProvider = '00000000-0000-4000-8000-000000000103';
const otherProvider = '00000000-0000-4000-8000-000000000104';
const community = '00000000-0000-4000-8000-000000000200';
const tokens = {
    first: 'synthetic-network-provider-1',
    unverified: 'synthetic-network-provider-2',
    private: 'synthetic-community-provider',
    other: 'synthetic-network-provider-4',
};

const request = (method: string, body?: unknown) => new NextRequest('https://example.test/api/personal-technician-jobs', {
    method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
});
const providerContext = (token: string) => ({ params: Promise.resolve({ token }) });
const login = (id: string, confirmed = true) => { state.user = { id, email_confirmed_at: confirmed ? '2026-09-01' : undefined }; };
const sample = { providerId: firstProvider, commune: 'Ñuñoa', description: 'Revisar fuga del lavaplatos de la cocina.',
    phone: '+56 9 0000 0011', preferredDate: '2099-03-12', preferredTime: '11:00', sharePhoneOnHire: true };
let db: PGlite;

beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth;
        create table auth.users (id uuid primary key);
        create table public.profiles (id uuid primary key, role text not null, community_id uuid);
        create table public.service_providers (id uuid primary key, name text not null, verified boolean not null, community_id uuid, user_id uuid);
        create table public.service_provider_links (
            id uuid primary key default gen_random_uuid(), provider_id uuid not null, community_id uuid, token_hash text not null unique,
            expires_at timestamptz, revoked_at timestamptz, last_used_at timestamptz, use_count int default 0
        );
        grant all on public.profiles, public.service_providers, public.service_provider_links to service_role;
    `);
    const directory = 'supabase/migrations';
    const migration = readdirSync(directory).find(file => file.endsWith('_personal_technician_jobs.sql'));
    if (!migration) throw new Error('Missing personal_technician_jobs migration');
    await db.exec(readFileSync(directory + '/' + migration, 'utf8'));
    for (const [uid, comm] of [[client, null], [outsider, null], [member, community]]) {
        await db.query('insert into auth.users values ($1)', [uid]);
        await db.query("insert into public.profiles values ($1, 'resident', $2)", [uid, comm]);
    }
    for (const [id, verified, comm, token] of [
        [firstProvider, true, null, tokens.first], [unverified, false, null, tokens.unverified],
        [privateProvider, true, community, tokens.private], [otherProvider, true, null, tokens.other],
    ]) {
        await db.query("insert into public.service_providers (id, name, verified, community_id) values ($1, 'Técnico QA ficticio', $2, $3)", [id, verified, comm]);
        await db.query("insert into public.service_provider_links (provider_id, community_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '30 days')",
            [id, comm, hashSecret(String(token))]);
    }
    state.admin = createPgliteSupabase(db);
});
afterAll(async () => { await db?.close(); });

describe('personal technician hiring: real route handlers and isolated Postgres', () => {
    it('restricts the personal history path precisely and disallows direct table access', async () => {
        expect(isPersonalDashboardPath('/services/my-requests/personal')).toBe(true);
        expect(isPersonalDashboardPath('/services/provider-dashboard')).toBe(false);
        for (const role of [{ kind: 'anon' as const }, { kind: 'user' as const, userId: client }]) {
            const publicDb = createPgliteSupabase(db, role);
            expect((await publicDb.from('personal_technician_jobs').select('id')).error?.code).toBe('42501');
            expect((await publicDb.from('personal_technician_enrollments').select('provider_id')).error?.code).toBe('42501');
        }
    });

    it('requires verified email and a verified, opted-in external network technician', async () => {
        state.user = null;
        expect((await resident.POST(request('POST', sample))).status).toBe(401);
        login(client, false);
        expect((await resident.POST(request('POST', sample))).status).toBe(403);
        login(member);
        expect((await resident.POST(request('POST', sample))).status).toBe(403);
        login(client);
        expect((await resident.POST(request('POST', sample))).status).toBe(409);
        expect((await resident.POST(request('POST', { ...sample, providerId: privateProvider }))).status).toBe(404);
        expect((await tech.PATCH(request('PATCH', { action: 'enroll', enabled: true }), providerContext(tokens.unverified))).status).toBe(409);
        expect((await tech.PATCH(request('PATCH', { action: 'enroll', enabled: true }), providerContext(tokens.private))).status).toBe(404);
        expect((await tech.GET(request('GET'), providerContext('invalid-provider-token-123'))).status).toBe(404);
        expect((await tech.PATCH(request('PATCH', { action: 'enroll', enabled: true }), providerContext(tokens.first))).status).toBe(200);
    });

    it('requests, quotes and hires only between participants, revealing phone only after consented hire', async () => {
        login(client);
        await tech.PATCH(request('PATCH', { action: 'enroll', enabled: true }), providerContext(tokens.first));
        expect((await resident.POST(request('POST', { ...sample, sharePhoneOnHire: false }))).status).toBe(400);
        const made = await resident.POST(request('POST', sample));
        expect(made.status).toBe(201);
        expect(made.headers.get('cache-control')).toBe('private, no-store');
        const { job } = await made.json();
        expect(job).toMatchObject({ status: 'requested', requesterPhone: null });
        expect((await resident.POST(request('POST', sample))).status).toBe(409);

        const ownerInbox = await (await tech.GET(request('GET'), providerContext(tokens.first))).json();
        expect(ownerInbox.jobs).toEqual([expect.objectContaining({ id: job.id, requesterPhone: null })]);
        const otherInbox = await (await tech.GET(request('GET'), providerContext(tokens.other))).json();
        expect(otherInbox.jobs).toEqual([]);
        const quote = { action: 'quote', id: job.id, amountClp: 45000, details: 'Revisión y mano de obra.', date: '2099-03-12', time: '12:00' };
        expect((await tech.PATCH(request('PATCH', quote), providerContext(tokens.other))).status).toBe(409);
        const posted = await tech.PATCH(request('PATCH', quote), providerContext(tokens.first));
        expect(posted.status).toBe(200);
        expect((await posted.json()).job).toMatchObject({ status: 'quoted', quoteAmountClp: 45000, requesterPhone: null });
        expect((await tech.PATCH(request('PATCH', { ...quote, amountClp: 88000 }), providerContext(tokens.first))).status).toBe(409);

        login(outsider);
        expect((await (await resident.GET()).json()).jobs).toEqual([]);
        expect((await resident.PATCH(request('PATCH', { id: job.id, action: 'hire', acceptQuote: true, amountClp: 45000 }))).status).toBe(404);
        login(client);
        expect((await resident.PATCH(request('PATCH', { id: job.id, action: 'hire', amountClp: 45000 }))).status).toBe(409);
        expect((await resident.PATCH(request('PATCH', { id: job.id, action: 'hire', acceptQuote: true, amountClp: 44000 }))).status).toBe(409);
        const hired = await resident.PATCH(request('PATCH', { id: job.id, action: 'hire', acceptQuote: true, amountClp: 45000 }));
        expect(hired.status).toBe(200);
        expect((await hired.json()).job.status).toBe('hired');

        const finalInbox = await (await tech.GET(request('GET'), providerContext(tokens.first))).json();
        expect(finalInbox.jobs).toEqual([expect.objectContaining({ id: job.id, status: 'hired', requesterPhone: '+56900000011' })]);
        expect((await (await resident.GET()).json()).jobs).toEqual([expect.objectContaining({ id: job.id, status: 'hired', requesterPhone: null })]);
    });

    it('supports decline, cancellation, opt-out and revoked private links without exposing contact', async () => {
        login(outsider);
        await tech.PATCH(request('PATCH', { action: 'enroll', enabled: true }), providerContext(tokens.other));
        const draft = { ...sample, providerId: otherProvider };
        const asked = await resident.POST(request('POST', draft));
        expect(asked.status).toBe(201);
        const { job } = await asked.json();
        const decline = await tech.PATCH(request('PATCH', { id: job.id, action: 'decline' }), providerContext(tokens.other));
        expect(decline.status).toBe(200);
        expect((await decline.json()).job).toMatchObject({ status: 'declined', requesterPhone: null });

        const askedAgain = await resident.POST(request('POST', draft));
        expect(askedAgain.status).toBe(201);
        const second = (await askedAgain.json()).job;
        const optedOut = await tech.PATCH(request('PATCH', { action: 'enroll', enabled: false }), providerContext(tokens.other));
        expect((await optedOut.json()).optedIn).toBe(false);
        expect((await resident.POST(request('POST', draft))).status).toBe(409);
        const cancelled = await resident.PATCH(request('PATCH', { id: second.id, action: 'cancel' }));
        expect((await cancelled.json()).job).toMatchObject({ status: 'cancelled' });
        const inbox = await (await tech.GET(request('GET'), providerContext(tokens.other))).json();
        expect(inbox.jobs.length).toBe(2);
        expect(inbox.jobs.every((item: { requesterPhone: string | null }) => item.requesterPhone === null)).toBe(true);

        await db.query('update public.service_provider_links set revoked_at=now() where provider_id = $1', [otherProvider]);
        expect((await tech.GET(request('GET'), providerContext(tokens.other))).status).toBe(404);
    });
});
