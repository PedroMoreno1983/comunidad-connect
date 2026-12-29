/**
 * Cuántas consultas resuelve CoCo: el resultado sale de lo que pasó en el turno
 * (herramientas, errores, tarjetas) y de "¿Te sirvió?", nunca del texto.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const USER = '8bca3842-a85c-4746-89d4-d2a3d45c3b9e';
const COMMUNITY = '0ec125f4-770a-42ec-9327-6a694af69787';
const THREAD = '6f1e2d3c-4b5a-4c6d-8e7f-001122334455';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({
    inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
    updates: [] as Array<{ patch: unknown; filters: Record<string, unknown> }>,
    insertError: null as null | { message: string },
    matched: true,
}));
const state = vi.hoisted(() => ({ askCoCo: vi.fn() }));
vi.mock('@/lib/supabase/supabaseAdmin', () => {
    const from = (table: string) => ({
        insert: async (row: Record<string, unknown>) => {
            db.inserts.push({ table, row });
            return { error: table === 'coco_turn_outcomes' ? db.insertError : null };
        },
        delete: () => ({ lt: async () => ({ error: null }) }),
        update: (patch: unknown) => {
            const filters: Record<string, unknown> = {};
            const query = {
                eq: (key: string, value: unknown) => { filters[key] = value; return query; },
                select: async () => { db.updates.push({ patch, filters }); return { data: db.matched ? [{ id: 'x' }] : [], error: null }; },
            };
            return query;
        },
    });
    return { getSupabaseAdmin: () => ({ from }), supabaseAdmin: { from } };
});
vi.mock('@/lib/coco/session-store', () => ({
    getSession: vi.fn(async () => ({ conversation: [], user_context: { community_id: COMMUNITY, title: 'Nueva conversación' } })),
    saveDeliveredTurn: vi.fn(async () => undefined),
}));
vi.mock('@/lib/security/rateLimit', () => ({
    enforceDistributedRateLimit: vi.fn(async () => null),
    checkDistributedRateLimitBySubject: vi.fn(async () => true),
}));
vi.mock('@/lib/coco/webChatProfile', () => ({
    defaultChatKey: () => 'web:legacy',
    getWebChatProfile: vi.fn(async () => ({ id: USER, name: 'Vecina', role: 'resident', community_id: COMMUNITY, unit_id: 'unit-1' })),
}));
vi.mock('@/lib/coco/agent', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/coco/agent')>(), askCoCo: state.askCoCo }));

import { TEST_COMMUNITY_IDS } from '@/lib/config';
import { COCO_TOOL_POLICY } from '@/lib/coco/toolPolicy';
import { HANDOFF_TOOLS, buildResolutionReport, classifyTurn, conversationStatus, type CocoTurnSignal, type OutcomeRow } from '@/lib/coco/turnOutcomes';
import { POST } from '@/app/api/coco/route';
import { POST as FEEDBACK } from '@/app/api/coco/feedback/route';

const read = (ok: boolean): CocoTurnSignal => ({ type: 'tool', name: 'get_payment_status', ok, writes: false });
const write = (ok: boolean, name = 'create_reservation'): CocoTurnSignal => ({ type: 'tool', name, ok, writes: true });

beforeEach(() => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'clave-de-prueba');
    db.inserts = []; db.updates = []; db.insertError = null; db.matched = true;
    state.askCoCo.mockReset();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
});

describe('en qué quedó un turno', () => {
    it.each([
        ['respuesta de texto', { signals: [] }, 'answered'],
        ['consulta con datos', { signals: [read(true)] }, 'answered'],
        ['todas las consultas fallaron', { signals: [read(false), read(false)] }, 'failed'],
        ['una consulta falló y otra no', { signals: [read(false), read(true)] }, 'answered'],
        ['acción completada', { signals: [write(true)] }, 'completed'],
        ['acción fallida', { signals: [write(false)] }, 'failed'],
        ['reintento que salió bien', { signals: [write(false), write(true)] }, 'completed'],
        ['reclamo a la administración', { signals: [write(true, 'create_claim')] }, 'escalated'],
        ['espera la tarjeta', { signals: [read(true)], pending: true }, 'waiting'],
        ['tarjeta rechazada', { signals: [{ type: 'rejected' }] }, 'declined'],
        ['no terminó', { signals: [read(true), { type: 'unfinished' }] }, 'failed'],
        ['acción hecha y corte al cerrar', { signals: [write(true), { type: 'unfinished' }] }, 'completed'],
        ['acción fallida y corte al cerrar', { signals: [write(false), { type: 'unfinished' }] }, 'failed'],
        ['error', { signals: [write(true)], failed: true }, 'failed'],
    ] as Array<[string, Parameters<typeof classifyTurn>[0], string]>)('%s', (_name, input, expected) => {
        expect(classifyTurn(input)).toBe(expected);
    });

    it('las herramientas que derivan existen y escriben', () => {
        for (const name of HANDOFF_TOOLS) expect(COCO_TOOL_POLICY[name]).toMatchObject({ writes: true });
    });
});

describe('en qué terminó una conversación', () => {
    const turn = (outcome: OutcomeRow['outcome'], helpful: boolean | null = null) => ({ outcome, helpful });
    it.each([
        ['solo texto no cuenta como resuelta', [turn('answered')], 'unconfirmed'],
        ['la persona dijo que sirvió', [turn('answered', true)], 'resolved'],
        ['la persona dijo que no', [turn('answered', false)], 'partial'],
        ['un "no" sigue pesando aunque CoCo responda otra vez', [turn('answered', false), turn('answered')], 'partial'],
        ['aprobó y se completó', [turn('waiting'), turn('completed')], 'resolved'],
        ['tarjeta abandonada', [turn('waiting')], 'partial'],
        ['pasó a una persona', [turn('escalated', true), turn('completed')], 'escalated'],
    ] as Array<[string, ReturnType<typeof turn>[], string]>)('%s', (_name, rows, expected) => {
        expect(conversationStatus(rows)).toBe(expected);
    });
});

describe('informe', () => {
    const row = (user: string, at: string, extra: Partial<OutcomeRow> = {}): OutcomeRow => ({
        community_id: COMMUNITY, user_id: user, role: 'resident', conversation: `hilo-${user}`, topic: 'reservas',
        outcome: 'answered', helpful: null, created_at: `2026-12-20T${at}:00.000Z`, ...extra,
    });

    it('separa consultas por silencio y calcula las dos tasas', () => {
        const report = buildResolutionReport([
            row('c', '10:00', { outcome: 'escalated' }),
            row('a', '15:00', { helpful: false }), // otra consulta: 5 horas después
            row('a', '10:05', { outcome: 'completed' }),
            row('a', '10:00', { outcome: 'waiting' }),
            row('b', '10:00'),
        ], new Map([[COMMUNITY, 'Edificio']]), 30);
        expect(report.overall).toEqual({ people: 3, total: 4, resolved: 1, partial: 1, escalated: 1, unconfirmed: 1, confirmedPct: 25, selfServedPct: 50 });
        expect(report.communities).toMatchObject([{ name: 'Edificio', counts: { total: 4 } }]);
        expect(report.topics).toMatchObject([{ topic: 'reservas', counts: { total: 4 } }]);
    });

    it('con menos de 3 personas no muestra cifras', () => {
        const report = buildResolutionReport([row('a', '10:00'), row('b', '10:00')], new Map(), 30);
        expect(report.overall).toBeNull();
        expect(report.communities[0].counts).toBeNull();
        expect(report.topics).toEqual([]);
    });

    it.each([...TEST_COMMUNITY_IDS, '00000000-0000-0000-0000-000000000000'])('la comunidad de pruebas %s no cuenta', id => {
        const report = buildResolutionReport(['a', 'b', 'c'].map(user => row(user, '10:00', { community_id: id })), new Map(), 30);
        expect(report.overall).toBeNull();
        expect(report.communities).toEqual([]);
    });
});

describe('POST /api/coco', () => {
    const send = async (body: Record<string, unknown>) => {
        const response = await POST(new NextRequest('http://localhost/api/coco', { method: 'POST', body: JSON.stringify({ currentPage: '/chat', threadId: THREAD, ...body }) }));
        return { status: response.status, data: await response.json() };
    };
    const outcomes = () => db.inserts.filter(item => item.table === 'coco_turn_outcomes').map(item => item.row);
    const question = 'explícame con calma lo del tercer punto que me dijiste ayer';

    it('registra el resultado sin el texto y devuelve el id para "¿Te sirvió?"', async () => {
        state.askCoCo.mockImplementation(async (_message, _session, _user, options) => {
            options.onSignal({ type: 'tool', name: 'create_reservation', ok: true, writes: true });
            return { reply: 'Listo.', updatedHistory: [] };
        });
        const { data } = await send({ message: question });
        expect(data.reply).toContain('Listo.');
        expect(outcomes()).toMatchObject([{ id: data.outcomeId, outcome: 'completed', user_id: USER, community_id: COMMUNITY, channel: 'web' }]);
        expect(JSON.stringify(outcomes())).not.toContain('tercer punto');
        expect(JSON.stringify(outcomes())).not.toContain(THREAD);
    });

    it('una tarjeta pendiente se registra, pero no pregunta si sirvió', async () => {
        state.askCoCo.mockResolvedValue({ reply: '', updatedHistory: [], pendingActions: [{ toolUseId: 't', name: 'create_reservation', input: {}, title: 'Reservar', summary: '' }] });
        const { data } = await send({ message: question });
        expect(data.pendingActions).toHaveLength(1);
        expect(data.outcomeId).toBeUndefined();
        expect(outcomes()).toMatchObject([{ outcome: 'waiting' }]);
    });

    it('si la tabla no existe, la respuesta llega igual', async () => {
        db.insertError = { message: 'relation does not exist' };
        state.askCoCo.mockResolvedValue({ reply: 'Hola.', updatedHistory: [] });
        const { status, data } = await send({ message: question });
        expect(status).toBe(200);
        expect(data.reply).toContain('Hola.');
        expect(data.outcomeId).toBeUndefined();
    });

    it('un pedido vacío o una despedida no cuentan como consulta', async () => {
        await send({ message: '' });
        state.askCoCo.mockResolvedValue({ reply: 'Chao.', updatedHistory: [] });
        await send({ message: 'eso es todo' });
        expect(outcomes()).toEqual([]);
    });
});

describe('POST /api/coco/feedback', () => {
    const send = (body: unknown) => FEEDBACK(new NextRequest('http://localhost/api/coco/feedback', { method: 'POST', body: JSON.stringify(body) }));

    it('solo cambia una respuesta propia', async () => {
        expect((await send({ outcomeId: THREAD, helpful: true })).status).toBe(200);
        expect(db.updates).toEqual([{ patch: { helpful: true }, filters: { id: THREAD, user_id: USER } }]);
        db.matched = false;
        expect((await send({ outcomeId: THREAD, helpful: true })).status).toBe(404);
    });

    it('rechaza datos mal formados', async () => {
        expect((await send({ outcomeId: 'x', helpful: true })).status).toBe(400);
        expect((await send({ outcomeId: THREAD, helpful: 'sí' })).status).toBe(400);
        expect(db.updates).toEqual([]);
    });
});
