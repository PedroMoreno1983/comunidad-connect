/**
 * La respuesta de CoCo mientras se escribe: qué se muestra, qué se descarta y
 * que la definitiva sea la misma que sin transmisión. Sin API.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const model = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: model.create, stream: model.stream }; } }));
vi.mock('@/lib/ai/budget', () => ({
    enforceAiBudget: vi.fn(async () => undefined), isAiBudgetExceededError: () => false, recordAiUsage: vi.fn(async () => undefined),
    estimateAiCostCents: () => 0, estimateTokensFromText: () => 1, estimateTokensFromMessages: () => 1,
}));
vi.mock('@/lib/operations/audit', () => ({ recordOperationEvent: vi.fn(async () => ({ ok: true })), sanitizeMetadata: (value: unknown) => value }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({ getSupabaseAdmin: () => ({ from() {
    const builder = { select: () => builder, update: () => builder, eq: () => builder, maybeSingle: async () => ({ data: null, error: null }) };
    return builder;
} }) }));
vi.mock('@/lib/coco/memory', () => ({ loadCoCoMemoryContext: async () => '' }));
vi.mock('@/lib/coco/proactive', () => ({ getProactiveContext: async () => '' }));
const tools = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('@/lib/coco/tools', () => ({
    TOOL_DEFINITIONS: ['search_parking', 'book_parking', 'create_reservation'].map(name => ({ name, description: name, input_schema: { type: 'object', properties: {} } })),
    MUTATING_TOOLS: new Set(['book_parking', 'create_reservation']),
    executeTool: tools.execute,
    describePendingAction: () => ({ title: 'Reservar estacionamiento', summary: '' }),
    isToolOfferedFor: () => true,
}));

import { askCoCo } from '@/lib/coco/agent';
import { STREAM_CONTENT_TYPE, applyStreamEvent, createReplyCleaner, readCoCoReply } from '@/lib/coco/liveReply';
import type { SessionData } from '@/lib/coco/session-store';
import type { CoCoLiveReply, CoCoStreamEvent } from '@/lib/types';

const usage = { input_tokens: 1, output_tokens: 1 };
const user = { user_id: 'u1', role: 'resident', community_id: 'c1', unit_id: 'unit-1', name: 'Carla' };
/** Una ronda transmitida: el texto en trozos y el mensaje final. */
function round(deltas: string[], toolUse?: { id: string; name: string }) {
    const content = [
        ...(deltas.length ? [{ type: 'text', text: deltas.join('') }] : []),
        ...(toolUse ? [{ type: 'tool_use', ...toolUse, input: {} }] : []),
    ];
    return () => {
        let listener: (delta: string) => void = () => undefined;
        const stream = {
            on: (_event: string, callback: typeof listener) => { listener = callback; return stream; },
            finalMessage: async () => { deltas.forEach(delta => listener(delta)); return { content, stop_reason: toolUse ? 'tool_use' : 'end_turn', usage }; },
        };
        return stream;
    };
}
const watch = () => {
    const events: CoCoStreamEvent[] = [];
    return { events, onLive: (event: CoCoStreamEvent) => { events.push(event); }, shown: () => events.reduce<CoCoLiveReply>(applyStreamEvent, { text: '', status: '' }) };
};

beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', '');
    model.create.mockReset(); model.stream.mockReset(); tools.execute.mockReset();
});

describe('texto parcial', () => {
    it('nunca muestra órdenes de la interfaz ni identificadores, aunque lleguen partidos', () => {
        const clean = createReplyCleaner();
        const shown = ['Tu reserva 123e45', '67-e89b-42d3-a456-426614174000 está ', 'lista. NAVE', 'GAR:/amen', 'ities CMD:CONF', 'ETTI ¡Que la ', 'disfrutes! '].map(clean);
        for (const part of shown) expect(part).not.toMatch(/123e|4567|NAVE|CMD|GAR/);
        expect(shown.join('').replace(/\s+/g, ' ')).toBe('Tu reserva identificador interno protegido está lista. ¡Que la disfrutes! ');
    });
});

describe('askCoCo en vivo', () => {
    it('muestra qué consulta, descarta el "voy a revisar" y escribe la respuesta', async () => {
        tools.execute.mockResolvedValue({ spots: [] });
        model.stream.mockImplementationOnce(round(['Voy a ', 'revisar. '], { id: 't1', name: 'search_parking' })).mockImplementationOnce(round(['No hay ', 'estacionamientos ', 'libres. ']));
        const live = watch();
        const result = await askCoCo('¿Qué estacionamientos hay libres mañana?', null, user, { onLive: live.onLive });
        expect(live.events.find(event => event.type === 'status')).toEqual({ type: 'status', label: 'Revisando disponibilidad' });
        expect(live.shown().text.trim()).toBe(result.reply);
        expect(model.create).not.toHaveBeenCalled();
    });

    it('si se pidió una acción no adelanta texto: podría decir "listo" sin haberla hecho', async () => {
        model.create.mockResolvedValue({ content: [{ type: 'text', text: 'Listo, reservé el quincho.' }], stop_reason: 'end_turn', usage });
        const live = watch();
        const result = await askCoCo('Resérvame el quincho mañana de 13:00 a 17:00', null, user, { onLive: live.onLive });
        expect(model.stream).not.toHaveBeenCalled();
        expect(live.events.some(event => event.type === 'text')).toBe(false);
        expect(result.reply).toContain('No se realizaron cambios');
    });

    it('si explica por qué no puede, esa explicación llega a la persona', async () => {
        model.create.mockResolvedValue({ content: [{ type: 'text', text: 'No puedo reservar el quincho: la administración lo cerró por mantención.' }], stop_reason: 'end_turn', usage });
        const result = await askCoCo('Resérvame el quincho mañana de 13:00 a 17:00', null, user);
        expect(result.reply).toContain('lo cerró por mantención');
    });

    it('tras aprobar, lo hecho aparece de inmediato y sigue a la vista mientras consulta', async () => {
        tools.execute.mockResolvedValue({ success: true });
        model.stream.mockImplementationOnce(round([], { id: 't2', name: 'search_parking' })).mockImplementationOnce(round(['Algo más. ']));
        const session = { conversation: [{ role: 'user', content: 'Reserva' }, { role: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'book_parking', input: {} }] }], user_context: {}, last_activity: new Date().toISOString() } as unknown as SessionData;
        const live = watch();
        await askCoCo('', session, user, { resolutions: { b1: 'approved' }, onLive: live.onLive });
        expect(live.events[0]).toMatchObject({ type: 'text', delta: expect.stringContaining('completada') });
        expect(live.events[1]).toMatchObject({ type: 'status', keep: expect.stringContaining('completada') });
        expect(live.shown().status).toBe('');
        expect(live.shown().text).toMatch(/completada[\s\S]*Algo más/);
    });
});

describe('lectura en el chat', () => {
    const streamed = (chunks: Uint8Array[]) => new Response(new ReadableStream({ start(controller) { chunks.forEach(chunk => controller.enqueue(chunk)); controller.close(); } }), { headers: { 'content-type': `${STREAM_CONTENT_TYPE}; charset=utf-8` } });
    const lines = (...events: CoCoStreamEvent[]) => new TextEncoder().encode(events.map(event => `${JSON.stringify(event)}\n`).join(''));

    it('arma los eventos aunque un carácter llegue partido, y entrega la respuesta definitiva', async () => {
        const bytes = lines({ type: 'text', delta: 'Mañana ñandú ' }, { type: 'done', status: 200, body: { reply: 'Final', outcomeId: 'o1' } });
        const seen: string[] = [];
        const body = await readCoCoReply(streamed(Array.from(bytes, byte => new Uint8Array([byte]))), live => seen.push(live.text));
        expect(seen).toEqual(['Mañana ñandú ']);
        expect(body).toEqual({ reply: 'Final', outcomeId: 'o1' });
    });

    it('un error del servidor y una conexión cortada se informan', async () => {
        await expect(readCoCoReply(streamed([lines({ type: 'done', status: 429, body: { reply: 'Sin cupo.' } })]))).rejects.toThrow('Sin cupo.');
        await expect(readCoCoReply(streamed([lines({ type: 'text', delta: 'Hola ' })]))).rejects.toThrow('Se cortó la conexión');
        await expect(readCoCoReply(Response.json({ reply: 'No.' }, { status: 500 }))).rejects.toThrow('No.');
        expect(await readCoCoReply(Response.json({ reply: 'Sí.' }))).toEqual({ reply: 'Sí.' });
    });
});
