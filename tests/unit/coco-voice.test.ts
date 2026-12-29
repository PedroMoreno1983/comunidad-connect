/** Notas de voz: el audio que graba el navegador, la ruta que lo transcribe y los adjuntos de Twilio. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const profile = vi.hoisted(() => ({ value: { id: 'u1', role: 'resident', community_id: 'c1', unit_id: null } as object | null }));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: async () => profile.value }));
vi.mock('@/lib/security/rateLimit', () => ({ enforceDistributedRateLimit: async () => null }));
const budget = vi.hoisted(() => ({ enforce: vi.fn(async (input: unknown) => { void input; }), record: vi.fn(async (input: unknown) => { void input; }) }));
vi.mock('@/lib/ai/budget', () => ({
    enforceAiBudget: budget.enforce, recordAiUsage: budget.record,
    isAiBudgetExceededError: (error: unknown) => error instanceof Error && error.name === 'AiBudgetExceededError',
}));

import { POST } from '@/app/api/coco/transcribe/route';
import { readWhatsAppAttachments, twilioCredentialsFor, twilioRedirectAllowed } from '@/lib/coco/inboundMediaFetch';
import { encodeWav, isWav, MAX_VOICE_BYTES, MAX_VOICE_SECONDS, VOICE_SAMPLE_RATE } from '@/lib/coco/voiceRules';

const wav = encodeWav(new Float32Array(VOICE_SAMPLE_RATE).fill(0.5));
const post = (body: BodyInit) => POST(new Request('https://conviveconnect.com/api/coco/transcribe', { method: 'POST', body }));
const gemini = (text: string) => Response.json({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 8, totalTokenCount: 68 } });
const fetchMock = vi.fn();

beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('GEMINI_API_KEY', 'clave');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    budget.enforce.mockReset();
    budget.record.mockClear();
    profile.value = { id: 'u1', role: 'resident', community_id: 'c1', unit_id: null };
});

describe('grabación', () => {
    it('arma un WAV válido, y dos minutos caben en el límite de Vercel', () => {
        const view = new DataView(wav);
        expect(isWav(new Uint8Array(wav))).toBe(true);
        expect(view.getUint32(24, true)).toBe(VOICE_SAMPLE_RATE);
        expect(view.getUint32(40, true)).toBe(VOICE_SAMPLE_RATE * 2);
        expect(view.getInt16(44, true)).toBe(Math.trunc(0.5 * 0x7fff));
        expect(44 + MAX_VOICE_SECONDS * VOICE_SAMPLE_RATE * 2).toBeLessThan(MAX_VOICE_BYTES);
        expect(MAX_VOICE_BYTES).toBeLessThan(4.5 * 1024 * 1024);
    });
});

describe('transcripción', () => {
    it('devuelve el texto, pasa por el presupuesto y registra el consumo', async () => {
        fetchMock.mockResolvedValue(gemini('Reserva el quincho para el sábado'));
        const response = await post(wav);
        expect(await response.json()).toEqual({ text: 'Reserva el quincho para el sábado' });
        expect(budget.enforce).toHaveBeenCalledTimes(1);
        expect(budget.record.mock.calls[0][0]).toMatchObject({ module: 'coco.voice', userId: 'u1', promptTokens: 60, metadata: { audioSeconds: 1, heard: true, latencyMs: expect.any(Number) } });
        // El transcriptor recibe el vocabulario del condominio y no gasta tiempo razonando.
        const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(sent.contents[0].parts[0].text).toContain('gastos comunes');
        expect(sent.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    });

    it('un silencio o una caída no inventan texto', async () => {
        fetchMock.mockResolvedValue(gemini('SIN_VOZ'));
        expect((await post(wav)).status).toBe(422);
        expect(budget.record.mock.calls[0][0]).toMatchObject({ metadata: { heard: false } });
        fetchMock.mockResolvedValue(new Response('', { status: 500 }));
        expect((await post(wav)).status).toBe(422);
    });

    it('rechaza sin sesión, lo que no es audio y lo demasiado largo, sin llamar a Gemini', async () => {
        expect((await post('hola')).status).toBe(400);
        expect((await post(new Uint8Array(MAX_VOICE_BYTES + 1))).status).toBe(413);
        profile.value = null;
        expect((await post(wav)).status).toBe(401);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sin presupuesto lo dice y no gasta', async () => {
        budget.enforce.mockRejectedValue(Object.assign(new Error('x'), { name: 'AiBudgetExceededError', reason: 'Llegaste al tope de hoy.' }));
        const response = await post(wav);
        expect(response.status).toBe(429);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('adjuntos de WhatsApp', () => {
    const shared = `AC${'a'.repeat(32)}`;
    const direct = `AC${'b'.repeat(32)}`;
    const url = (account: string) => `https://api.twilio.com/2010-04-01/Accounts/${account}/Messages/MM1/Media/ME1`;
    const env = { TWILIO_ACCOUNT_SID: direct, TWILIO_AUTH_TOKEN: 'directo', COCO_TWILIO_AUTH_TOKEN: 'compartido' };
    const decoded = (value: string | null) => Buffer.from((value || '').replace('Basic ', ''), 'base64').toString();

    it('usa la credencial de la cuenta dueña del archivo', () => {
        expect(decoded(twilioCredentialsFor(url(shared), env))).toBe(`${shared}:compartido`);
        expect(decoded(twilioCredentialsFor(url(direct), env))).toBe(`${direct}:directo`);
        expect(twilioCredentialsFor('https://api.twilio.com/otra', env)).toBeNull();
    });

    it('sigue la redirección al CDN sin mandar la credencial, y a ningún otro sitio', async () => {
        for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
        fetchMock
            .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: 'https://mms.twiliocdn.com/x' } }))
            .mockResolvedValueOnce(new Response('audio', { headers: { 'content-type': 'audio/ogg' } }))
            .mockResolvedValueOnce(gemini('Se cortó la luz del pasillo'));
        const read = await readWhatsAppAttachments([{ url: url(shared), contentType: 'audio/ogg' }]);
        expect(read.note).toContain('Se cortó la luz del pasillo');
        expect(fetchMock.mock.calls[1][1].headers).toBeUndefined();

        fetchMock.mockReset();
        fetchMock.mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: 'http://169.254.169.254/' } }));
        await readWhatsAppAttachments([{ url: url(shared), contentType: 'image/png' }]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(twilioRedirectAllowed('https://s3-external-1.amazonaws.com/otro-bucket/x')).toBe(false);
    });
});
