import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/ai/telemetry', () => ({ getAiHealthSnapshot: () => ({ ok: true }) }));

import { GET } from '@/app/api/ai/health/route';

function request(token?: string) {
    return new NextRequest('http://localhost/api/ai/health', {
        headers: token ? { 'x-ai-health-token': token } : {},
    });
}

describe('GET /api/ai/health', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('no responde sin AI_HEALTH_TOKEN, también fuera de producción', async () => {
        vi.stubEnv('NODE_ENV', 'development');
        vi.stubEnv('AI_HEALTH_TOKEN', '');
        expect((await GET(request())).status).toBe(503);
        vi.stubEnv('NODE_ENV', 'test');
        expect((await GET(request('cualquiera'))).status).toBe(503);
    });

    it('exige el token correcto en el header', async () => {
        vi.stubEnv('NODE_ENV', 'development');
        vi.stubEnv('AI_HEALTH_TOKEN', 'token-largo');
        expect((await GET(request())).status).toBe(401);
        expect((await GET(request('token-larg0'))).status).toBe(401);
        const ok = await GET(request('token-largo'));
        expect(ok.status).toBe(200);
        expect(await ok.json()).toEqual({ ok: true });
    });
});
