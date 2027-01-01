/**
 * El ciclo de CoCo en tareas de varios pasos y varios turnos, sin API (29-12-2026):
 * recuerda lo que consultó, cierra con lo obtenido si agota las rondas, no dice
 * que una acción aprobada "sigue pendiente" si el modelo se cae después, y
 * reintenta solo las lecturas que se cayeron.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const anthropic = vi.hoisted(() => ({ create: vi.fn(), calls: [] as Array<{ messages: Array<{ role: string; content: unknown }> }> }));
vi.mock('@anthropic-ai/sdk', () => ({
    default: class {
        messages = {
            create: async (params: { messages: Array<{ role: string; content: unknown }> }) => {
                anthropic.calls.push(JSON.parse(JSON.stringify(params)));
                return anthropic.create(params);
            },
        };
    },
}));
const budget = vi.hoisted(() => ({ enforce: vi.fn(async () => undefined) }));
vi.mock('@/lib/ai/budget', () => ({
    enforceAiBudget: budget.enforce,
    isAiBudgetExceededError: (error: unknown) => error instanceof Error && error.name === 'AiBudgetExceededError',
    recordAiUsage: vi.fn(async () => undefined),
    estimateAiCostCents: () => 0,
    estimateTokensFromText: (text: string) => Math.ceil(text.length / 4),
    estimateTokensFromMessages: () => 10,
}));
vi.mock('@/lib/operations/audit', () => ({ recordOperationEvent: vi.fn(async () => ({ ok: true })), sanitizeMetadata: (value: unknown) => value }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({
        from() {
            const builder = {
                select: () => builder, update: () => builder, eq: () => builder,
                maybeSingle: async () => ({ data: null, error: null }),
                then(resolve: (value: { data: null; error: null; count: number }) => void) { resolve({ data: null, error: null, count: 0 }); },
            };
            return builder;
        },
    }),
}));
vi.mock('@/lib/coco/memory', () => ({ loadCoCoMemoryContext: async () => '' }));
vi.mock('@/lib/coco/proactive', () => ({ getProactiveContext: async () => '' }));
const tools = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('@/lib/coco/tools', () => ({
    TOOL_DEFINITIONS: ['search_parking', 'book_parking', 'register_visitor', 'get_defaulters_list'].map(name => ({ name, description: name, input_schema: { type: 'object', properties: {} } })),
    MUTATING_TOOLS: new Set(['book_parking', 'register_visitor']),
    executeTool: tools.execute,
    describePendingAction: (name: string) => ({ title: name === 'register_visitor' ? 'Registrar visita' : 'Reservar estacionamiento', summary: '' }),
    isToolOfferedFor: () => true,
}));
const openai = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('openai', () => ({ default: class { chat = { completions: { create: openai.create } }; } }));

import { askCoCo, withRoundCache } from '@/lib/coco/agent';
import type { ConversationMessage, SessionData } from '@/lib/coco/session-store';
import { TRACE_MAX_AGE_MS, conversationForModel, splitForModel, traceForStorage, trimOldTraces, withCompletePairs } from '@/lib/coco/turnMemory';

const usage = { input_tokens: 10, output_tokens: 5 };
const user = { user_id: 'u1', role: 'resident', community_id: 'c1', unit_id: 'unit-1', name: 'Carla' };
const text = (value: string) => ({ content: [{ type: 'text', text: value }], stop_reason: 'end_turn', usage });
const call = (id: string, name: string, input: object = {}) => ({ content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id, name, input }], stop_reason: 'tool_use', usage });
const session = (conversation: ConversationMessage[], last_activity = new Date().toISOString()) => ({ conversation, user_context: {}, last_activity }) as SessionData;
const pair = (id: string): ConversationMessage[] => [
    { role: 'assistant', content: [{ type: 'tool_use', id, name: 'search_parking', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: '{}' }] },
];
const paused = () => session([
    { role: 'user', content: 'Registra a Paula y busca estacionamiento.' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'visit', name: 'register_visitor', input: { visitor_name: 'Paula' } }] },
]);

beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('OPENAI_API_KEY', '');
    anthropic.calls.length = 0;
    anthropic.create.mockReset();
    openai.create.mockReset();
    tools.execute.mockReset();
    budget.enforce.mockReset();
    budget.enforce.mockResolvedValue(undefined);
});

describe('memoria de lo consultado entre turnos', () => {
    it('"reserva el segundo" llega al modelo con los identificadores que ya buscó', async () => {
        tools.execute.mockResolvedValue({ spots: [{ spot_id: 'e01' }, { spot_id: 'e07' }] });
        anthropic.create.mockResolvedValueOnce(call('s1', 'search_parking')).mockResolvedValueOnce(text('Hay dos: el A y el B.'));
        const first = await askCoCo('¿Qué hay libre mañana?', null, user);
        expect(first.updatedHistory.map(turn => typeof turn.content === 'string' ? turn.role : 'detalle')).toEqual(['user', 'detalle', 'detalle', 'assistant']);
        expect(JSON.stringify(first.updatedHistory)).not.toContain('thinking');

        anthropic.create.mockResolvedValueOnce(call('b1', 'book_parking', { spot_id: 'e07' }));
        const second = await askCoCo('Toma el segundo', session(first.updatedHistory), user);
        expect(JSON.stringify(anthropic.calls[2].messages)).toContain('e07');
        expect(second.pendingActions?.[0].input).toEqual({ spot_id: 'e07' });
        expect(tools.execute).toHaveBeenCalledTimes(1);
    });

    it('después de aprobar, la escritura y su resultado siguen en el historial', async () => {
        tools.execute.mockResolvedValue({ success: true, visitor_id: 'v1' });
        anthropic.create.mockResolvedValue(text('Listo.'));
        const done = await askCoCo('', paused(), user, { resolutions: { visit: 'approved' } });
        expect(JSON.stringify(done.updatedHistory)).toContain('v1');
        expect(done.updatedHistory.at(-1)?.content).toMatch(/completada/);
        await askCoCo('sigue', session(done.updatedHistory), user);
        expect(anthropic.calls.at(-1)?.messages.filter(turn => JSON.stringify(turn.content).includes('"visit"'))).toHaveLength(2);
    });

    it('conserva el detalle de dos turnos, y lo conversado completo', () => {
        const turns = ['a', 'b', 'c'].flatMap((id): ConversationMessage[] => [{ role: 'user', content: id }, ...pair(id), { role: 'assistant', content: `r-${id}` }]);
        const trimmed = trimOldTraces(turns);
        expect(JSON.stringify(trimmed)).not.toContain('"id":"a"');
        expect(JSON.stringify(trimmed)).toContain('"id":"b"');
        expect(trimmed.filter(turn => typeof turn.content === 'string')).toHaveLength(6);
    });

    it('la ventana cuenta mensajes conversados y nunca parte un par', () => {
        const turns: ConversationMessage[] = [{ role: 'user', content: 'uno' }, ...pair('x'), ...pair('y'), { role: 'assistant', content: 'dos' }];
        expect(splitForModel(turns, 2)).toEqual({ archived: [], recent: turns });
        expect(splitForModel(turns, 1)).toEqual({ archived: turns.slice(0, 5), recent: turns.slice(5) });
        expect(withCompletePairs(turns.slice(2))).toEqual(turns.slice(3));
        expect(withCompletePairs([pair('z')[0], { role: 'user', content: 'hola' }])).toEqual([{ role: 'user', content: 'hola' }]);
    });

    it('pasada media hora no reutiliza datos, salvo una tarjeta pendiente', () => {
        const now = Date.now();
        const old = new Date(now - TRACE_MAX_AGE_MS - 1).toISOString();
        const turns: ConversationMessage[] = [{ role: 'user', content: 'uno' }, ...pair('x'), { role: 'assistant', content: 'dos' }];
        expect(conversationForModel(turns, old, now)).toEqual([turns[0], turns[3]]);
        const waiting = [...turns, { role: 'user' as const, content: 'tres' }, pair('card')[0]];
        expect(conversationForModel(waiting, old, now)).toEqual(waiting);
    });

    it('no guarda credenciales y recorta resultados largos', () => {
        const stored = JSON.stringify(traceForStorage([
            pair('c')[0], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c', content: JSON.stringify({ ok: true, credential: { url: 'https://secreto.cl' } }) }] },
            pair('l')[0], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'l', content: 'x'.repeat(50_000) }] },
        ]));
        expect(stored).not.toContain('secreto');
        expect(stored).toContain('resultado recortado');
        expect(stored.length).toBeLessThan(8_000);
    });
});

describe('cierre y recuperación', () => {
    it('al agotar las rondas responde con lo obtenido, sin más herramientas', async () => {
        tools.execute.mockResolvedValue({ spots: [] });
        for (let round = 0; round < 3; round += 1) anthropic.create.mockResolvedValueOnce(call(`s${round}`, 'search_parking'));
        anthropic.create.mockResolvedValueOnce(text('Revisé tres días y no hay cupo.'));
        const result = await askCoCo('Busca', null, user, { maxToolRounds: 3 });
        expect(result.reply).toBe('Revisé tres días y no hay cupo.');
        expect(anthropic.create).toHaveBeenCalledTimes(4);
        expect(anthropic.calls[3]).toMatchObject({ tool_choice: { type: 'none' } });
        expect(JSON.stringify(result.updatedHistory)).not.toContain('Ya usaste todas');
    });

    it('la vía que responde dentro del webhook no suma una llamada, y conserva lo consultado', async () => {
        tools.execute.mockResolvedValue({ spots: ['e01'] });
        anthropic.create.mockResolvedValue(call('s', 'search_parking'));
        const result = await askCoCo('Busca', null, { ...user, syncReply: true }, { maxToolRounds: 1 });
        expect(anthropic.create).toHaveBeenCalledTimes(1);
        expect(result.reply).toContain('sigue');
        expect(JSON.stringify(result.updatedHistory)).toContain('e01');
    });

    it.each([
        ['el modelo se cae', () => anthropic.create.mockRejectedValue(new Error('529'))],
        ['se acaba el presupuesto', () => budget.enforce.mockRejectedValue(Object.assign(new Error('Sin cupo.'), { name: 'AiBudgetExceededError', reason: 'Sin cupo.' }))],
    ])('si %s después de aprobar, informa lo ejecutado', async (_case, fail) => {
        tools.execute.mockResolvedValue({ success: true, visitor_id: 'v1' });
        fail();
        const result = await askCoCo('', paused(), user, { resolutions: { visit: 'approved' } });
        expect(result.reply).toMatch(/Registrar visita: completada/);
        expect(result.reply).toContain('no hace falta repetirlo');
        expect(result.pendingActions).toBeUndefined();
        expect(tools.execute).toHaveBeenCalledTimes(1);
    });

    it('si el modelo se cae sin nada aprobado, el error sube como antes', async () => {
        anthropic.create.mockRejectedValue(new Error('529'));
        await expect(askCoCo('Busca', null, user)).rejects.toThrow('529');
    });

    it('repite una vez la lectura que se cayó y marca el fallo si insiste', async () => {
        tools.execute.mockResolvedValue({ error: 'Error ejecutando herramienta search_parking' });
        anthropic.create.mockResolvedValueOnce(call('s', 'search_parking')).mockResolvedValueOnce(text('No pude consultar.'));
        await askCoCo('Busca', null, user);
        expect(tools.execute).toHaveBeenCalledTimes(2);
        expect(anthropic.calls[1].messages.at(-1)?.content).toEqual([expect.objectContaining({ is_error: true })]);
    });

    it('nunca repite una escritura ni un rechazo de negocio', async () => {
        tools.execute.mockResolvedValue({ error: 'Error ejecutando herramienta register_visitor' });
        anthropic.create.mockResolvedValue(text('Falló.'));
        await askCoCo('', paused(), user, { resolutions: { visit: 'approved' } });
        expect(tools.execute).toHaveBeenCalledTimes(1);

        tools.execute.mockReset();
        tools.execute.mockResolvedValue({ error: 'No hay cupos.' });
        anthropic.create.mockReset();
        anthropic.create.mockResolvedValueOnce(call('s', 'search_parking')).mockResolvedValueOnce(text('Sin cupos.'));
        await askCoCo('Busca', null, user);
        expect(tools.execute).toHaveBeenCalledTimes(1);
    });
});

describe('costo y proveedor', () => {
    it('cada ronda deja en caché lo anterior, sin guardar la marca', async () => {
        tools.execute.mockResolvedValue({ spots: [] });
        anthropic.create.mockResolvedValueOnce(call('s', 'search_parking')).mockResolvedValueOnce(text('Nada.'));
        const result = await askCoCo('Busca', null, user);
        for (const request of anthropic.calls) {
            expect(JSON.stringify(request.messages).match(/cache_control/g)).toHaveLength(1);
            expect(request.messages.at(-1)?.content).toEqual([expect.objectContaining({ cache_control: { type: 'ephemeral' } })]);
        }
        expect(JSON.stringify(result.updatedHistory)).not.toContain('cache_control');
        const original = [{ role: 'user' as const, content: 'hola' }];
        withRoundCache(original);
        expect(original).toEqual([{ role: 'user', content: 'hola' }]);
    });

    it('OpenAI sigue primero por defecto; COCO_CHAT_PROVIDER=anthropic usa Claude', async () => {
        vi.stubEnv('OPENAI_API_KEY', 'k');
        vi.stubEnv('ANTHROPIC_API_KEY', 'k');
        openai.create.mockResolvedValue({ choices: [{ finish_reason: 'stop', message: { content: 'Hola' } }], usage: { prompt_tokens: 100, completion_tokens: 1 } });
        anthropic.create.mockResolvedValue(text('Hola'));
        await askCoCo('Busca', null, user);
        expect([openai.create.mock.calls.length, anthropic.calls.length]).toEqual([1, 0]);
        vi.stubEnv('COCO_CHAT_PROVIDER', 'anthropic');
        await askCoCo('Busca', null, user);
        expect([openai.create.mock.calls.length, anthropic.calls.length]).toEqual([1, 1]);
    });

    it('con OpenAI también cierra con lo obtenido al agotar las rondas', async () => {
        vi.stubEnv('OPENAI_API_KEY', 'k');
        tools.execute.mockResolvedValue({ spots: [] });
        openai.create.mockResolvedValueOnce({ choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'search_parking', arguments: '{}' } }] } }] })
            .mockResolvedValueOnce({ choices: [{ finish_reason: 'stop', message: { content: 'No hay cupo.' } }] });
        const result = await askCoCo('Busca', null, user, { maxToolRounds: 1 });
        expect(result.reply).toBe('No hay cupo.');
        expect(openai.create.mock.calls[1][0].tool_choice).toBe('none');
    });
});

describe('acciones pedidas, sin obligar la herramienta', () => {
    const ask = 'Registra la visita de Paula';
    const staff = { ...user, role: 'concierge' };

    it('nunca fuerza tool_choice con Claude, y manda esfuerzo y tope explícitos', async () => {
        anthropic.create.mockResolvedValueOnce(call('v1', 'register_visitor', { visitor_name: 'Paula' }));
        const result = await askCoCo(ask, null, staff);
        expect(result.pendingActions).toHaveLength(1);
        expect(anthropic.calls[0]).toMatchObject({ model: 'claude-sonnet-5-6', output_config: { effort: 'medium' }, max_tokens: 8192 });
        expect(anthropic.calls[0]).not.toHaveProperty('tool_choice');
        expect(JSON.stringify((anthropic.calls[0] as unknown as { system: unknown }).system)).toContain('register_visitor: llámala');
    });

    it('si no la llama, insiste una vez y llega la tarjeta', async () => {
        anthropic.create.mockResolvedValueOnce(text('Claro.')).mockResolvedValueOnce(call('v1', 'register_visitor', { visitor_name: 'Paula' }));
        const result = await askCoCo(ask, null, staff);
        expect(anthropic.create).toHaveBeenCalledTimes(2);
        expect(result.pendingActions).toHaveLength(1);
        expect(JSON.stringify(result.updatedHistory.filter(turn => typeof turn.content === 'string'))).toContain(ask);
    });

    it('deja pasar la pregunta por un dato, pero nunca un "listo" sin tarjeta', async () => {
        anthropic.create.mockResolvedValue(text('¿A qué hora llega Paula?'));
        expect((await askCoCo(ask, null, staff)).reply).toBe('¿A qué hora llega Paula?');
        for (const lie of ['Listo, Paula quedó registrada. ¿Algo más?', 'Ya registré a Paula. ¿Te ayudo en otra cosa?', 'Paula está anotada.']) {
            anthropic.create.mockResolvedValue(text(lie));
            expect((await askCoCo(ask, null, staff)).reply).toMatch(/No se realizaron cambios/);
        }
    });

    it('una respuesta apoyada en una consulta vale aunque no haya tarjeta', async () => {
        tools.execute.mockResolvedValue({ spots: [] });
        anthropic.create.mockResolvedValueOnce(call('s1', 'search_parking')).mockResolvedValueOnce(text('Tu unidad no tiene visitas habilitadas ese día.'));
        expect((await askCoCo(ask, null, staff)).reply).toBe('Tu unidad no tiene visitas habilitadas ese día.');
    });

    it('si la búsqueda de herramientas queda en pausa, sigue; si el modelo se niega, responde algo', async () => {
        anthropic.create.mockResolvedValueOnce({ content: [{ type: 'text', text: 'Busco…' }], stop_reason: 'pause_turn', usage }).mockResolvedValueOnce(text('Hay dos libres.'));
        expect((await askCoCo('¿Qué hay libre para el domingo?', null, staff)).reply).toBe('Hay dos libres.');
        anthropic.create.mockResolvedValueOnce({ content: [], stop_reason: 'refusal', usage });
        expect((await askCoCo('¿Qué hay libre para el domingo?', null, staff)).reply).toMatch(/No puedo ayudarte/);
    });
});

describe('deuda preguntada horas después (29-12-2026)', () => {
    const admin = { user_id: 'u1', role: 'admin', community_id: 'c1', unit_id: null, name: 'Pedro' };
    const old = () => session([
        { role: 'user', content: '¿Cuánto deben gastos comunes?' },
        { role: 'assistant', content: 'Hoy no hay deuda: $0.' },
    ] as ConversationMessage[], new Date(Date.now() - TRACE_MAX_AGE_MS - 60_000).toISOString());

    it('si el modelo repite la cifra antigua, se le insiste y responde con la consulta', async () => {
        tools.execute.mockResolvedValue({ deuda_total: 0, cobros_emitidos: false });
        anthropic.create.mockResolvedValueOnce(text('Hoy no hay deuda ($0).'))
            .mockResolvedValueOnce(call('d1', 'get_defaulters_list'))
            .mockResolvedValueOnce(text('Todavía no se emite ningún cobro.'));
        const result = await askCoCo('Cuánto debo de gastos comunes?', old(), admin);
        expect(tools.execute).toHaveBeenCalledTimes(1);
        expect(result.reply).toContain('no se emite ningún cobro');
        expect(result.reply).not.toContain('Hoy no hay deuda');
        expect(JSON.stringify(anthropic.calls[0])).toContain('hace más de media hora');
        expect((anthropic.calls[0] as unknown as { model: string }).model).toMatch(/haiku/);
    });
    it('en una conversación reciente no se agrega el aviso', async () => {
        anthropic.create.mockResolvedValue(text('Hola.'));
        await askCoCo('hola', session(old().conversation), admin);
        expect(JSON.stringify(anthropic.calls[0])).not.toContain('hace más de media hora');
    });
});
