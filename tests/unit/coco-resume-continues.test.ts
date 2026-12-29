/**
 * Después de aprobar una tarjeta, CoCo sigue con el paso siguiente del pedido
 * en el mismo turno: ve la llamada y su resultado reales. Antes cerraba con un
 * resumen y, ante un "sigue", volvía a proponer la misma escritura (CoCo-Bench,
 * 07-12-2026). Con todo rechazado o con una credencial, cierra como antes.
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
vi.mock('@/lib/ai/budget', () => ({
    enforceAiBudget: vi.fn(async () => undefined),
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
    TOOL_DEFINITIONS: [
        { name: 'register_visitor', description: 'Registra una visita.', input_schema: { type: 'object', properties: {} } },
        { name: 'book_parking', description: 'Reserva estacionamiento.', input_schema: { type: 'object', properties: {} } },
        ...['create_reservation', 'list_community_agenda', 'list_active_polls', 'compare_supermarket_group_order', 'compare_shopping_list', 'save_shopping_list']
            .map(name => ({ name, description: name, input_schema: { type: 'object', properties: {} } })),
    ],
    MUTATING_TOOLS: new Set(['register_visitor', 'book_parking', 'create_reservation', 'save_shopping_list']),
    executeTool: tools.execute,
    describePendingAction: (name: string) => ({ title: name === 'register_visitor' ? 'Registrar visita' : 'Reservar estacionamiento', summary: '' }),
    isToolOfferedFor: (name: string, role: string) => name !== 'compare_shopping_list' || role === 'resident',
}));

import { askCoCo, requiredMutationTool } from '@/lib/coco/agent';
import type { SessionData } from '@/lib/coco/session-store';

const usage = { input_tokens: 10, output_tokens: 5 };
const user = { user_id: 'u1', role: 'resident', community_id: 'c1', unit_id: 'unit-1', name: 'Carla' };

function pausedSession(): SessionData {
    return {
        conversation: [
            { role: 'user', content: 'Registra a Paula como visita y resérvale estacionamiento.' },
            { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_visit', name: 'register_visitor', input: { visitor_name: 'Paula' } }] },
        ],
    } as unknown as SessionData;
}

describe('CoCo selecciona herramientas y sigue después de una aprobación', () => {
    beforeEach(() => {
        delete process.env.OPENAI_API_KEY;
        anthropic.calls.length = 0;
        anthropic.create.mockReset();
        tools.execute.mockReset();
        tools.execute.mockResolvedValue({ success: true, visitor_id: 'v1' });
    });

    it.each([
        'Consulta las votaciones activas y la agenda de la comunidad para los próximos 7 días. Solo lectura.',
        '¿Cuántos eventos tiene la agenda comunitaria entre el 21 y el 27 de diciembre de 2026?',
    ])('consulta la agenda sin permitir una reserva ni perder la respuesta: %s', async message => {
        anthropic.create.mockResolvedValueOnce({
            content: ['create_reservation', 'list_community_agenda', 'list_active_polls']
                .map(name => ({ type: 'tool_use', id: name, name, input: {} })),
            stop_reason: 'tool_use', usage,
        }).mockResolvedValueOnce({ content: [{ type: 'text', text: 'Sin eventos.' }], stop_reason: 'end_turn', usage });
        const result = await askCoCo(message, null, { ...user, role: 'admin' });
        // Sonnet 5.6 no admite obligar una herramienta: se le indica en las instrucciones.
        expect(anthropic.calls[0]).not.toHaveProperty('tool_choice');
        expect(JSON.stringify(anthropic.create.mock.calls[0][0].system)).toContain('list_community_agenda: llámala');
        expect(anthropic.create.mock.calls[0][0].tools).not.toContainEqual(expect.objectContaining({ name: 'create_reservation' }));
        expect(tools.execute.mock.calls.map(([name]) => name)).toEqual(['list_community_agenda', 'list_active_polls']);
        expect(result.pendingActions).toBeUndefined();
        expect(result.reply).toBe('Sin eventos.');
    });

    it('distingue consultas de reservas y órdenes explícitas', () => {
        for (const text of ['¿Cuál es mi reserva?', '¿Puedo reservar la piscina?', 'No quiero reservar nada', 'Solo lectura. Agenda el quincho']) {
            expect(requiredMutationTool(text, 'resident')).toBeUndefined();
        }
        for (const text of ['Agenda el quincho para mañana', 'Resérvame la piscina', 'Quiero agendar la sala']) {
            expect(requiredMutationTool(text, 'resident')).toBe('create_reservation');
        }
    });

    const quote = 'Compara en supermercados de Chile 2 bolsas de arroz grado 1 de 1 kg y 3 cajas de leche entera de 1 litro. No guardes listas ni cargues carros.';
    it('explica el límite del perfil en la primera consulta y al insistir, sin invocar pedidos grupales', async () => {
        const admin = { ...user, role: 'admin' };
        const first = await askCoCo(quote, null, admin);
        const followUp = await askCoCo('Sí, consulta el catálogo y compara esos dos productos sin guardar ni comprar.',
            { conversation: first.updatedHistory } as SessionData, admin);
        for (const result of [first, followUp]) {
            expect(result.reply).toContain('perfil de residente');
            expect(result.pendingActions).toBeUndefined();
        }
        expect(anthropic.create).not.toHaveBeenCalled();
        expect(tools.execute).not.toHaveBeenCalled();
    });

    it('mantiene la comparación personal del residente separada de una compra grupal explícita', async () => {
        const body = '2 x arroz grado 1 1 kg, 3 x leche entera 1 litro';
        anthropic.create.mockResolvedValueOnce({
            content: [{ type: 'tool_use', id: 'list', name: 'compare_shopping_list', input: { body } }],
            stop_reason: 'tool_use', usage,
        }).mockResolvedValue({ content: [{ type: 'text', text: 'Detalle por tienda.' }], stop_reason: 'end_turn', usage });
        const result = await askCoCo(quote, null, user);
        expect(result.pendingActions).toBeUndefined();
        expect(tools.execute).toHaveBeenCalledWith('compare_shopping_list', { body }, user);
        const group = expect.objectContaining({ name: 'compare_supermarket_group_order' });
        expect(anthropic.create.mock.calls[0][0].tools).not.toContainEqual(group);
        expect(anthropic.create.mock.calls[0][0].tools).not.toContainEqual(expect.objectContaining({ name: 'save_shopping_list' }));
        await askCoCo('Compara precios de la compra grupal de supermercado', null, { ...user, role: 'admin' });
        expect(anthropic.create.mock.calls[2][0].tools).toContainEqual(group);
    });

    it('con la escritura aprobada, el modelo ve su resultado y propone el paso siguiente', async () => {
        anthropic.create.mockResolvedValue({
            content: [{ type: 'tool_use', id: 'toolu_park', name: 'book_parking', input: { spot_id: 'e07' } }],
            stop_reason: 'tool_use', usage,
        });
        const response = await askCoCo('', pausedSession(), user, { resolutions: { toolu_visit: 'approved' } });

        expect(tools.execute).toHaveBeenCalledWith('register_visitor', { visitor_name: 'Paula' }, user);
        expect(anthropic.calls).toHaveLength(1);
        const messages = anthropic.calls[0].messages;
        expect(messages[messages.length - 1]).toEqual({ role: 'user', content: [expect.objectContaining({ type: 'tool_result', tool_use_id: 'toolu_visit' })] });
        expect(response.pendingActions?.map(action => action.name)).toEqual(['book_parking']);
        expect(response.reply).toMatch(/Registrar visita: completada/);
    });

    it('si el modelo termina con texto, la respuesta junta el resumen y su texto', async () => {
        anthropic.create.mockResolvedValue({ content: [{ type: 'text', text: 'Listo, Paula quedó registrada.' }], stop_reason: 'end_turn', usage });
        const response = await askCoCo('', pausedSession(), user, { resolutions: { toolu_visit: 'approved' } });

        expect(response.reply).toBe('Registrar visita: completada. La operacion se ejecuto correctamente.\n\nListo, Paula quedó registrada.');
        expect(response.updatedHistory[response.updatedHistory.length - 1]).toEqual({ role: 'assistant', content: response.reply });
        expect(response.pendingActions).toBeUndefined();
    });

    it('con todo rechazado cierra con el resumen, sin volver a llamar al modelo', async () => {
        const response = await askCoCo('', pausedSession(), user, { resolutions: { toolu_visit: 'rejected' } });

        expect(anthropic.calls).toHaveLength(0);
        expect(tools.execute).not.toHaveBeenCalled();
        expect(response.reply).toBe('Registrar visita: rechazada. No se realizaron cambios.');
    });

    it('con una credencial en el resultado cierra como antes, para mostrarla una sola vez', async () => {
        tools.execute.mockResolvedValue({ success: true, credential: { label: 'Enlace', url: 'https://ejemplo.cl/x' }, message: 'Enlace creado.' });
        const response = await askCoCo('', pausedSession(), user, { resolutions: { toolu_visit: 'approved' } });

        expect(anthropic.calls).toHaveLength(0);
        expect(response.storedReply).toMatch(/se muestra una sola vez/);
    });
});
