import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionData } from '@/lib/coco/session-store';
import { askCoCo } from '@/lib/coco/agent';
import { recordAiUsage } from '@/lib/ai/budget';

const fixtures = vi.hoisted(() => ({
    openai: vi.fn(),
    anthropic: vi.fn(),
    comparePersistedSupermarkets: vi.fn(),
    fetchSupermarketStorePolicies: vi.fn(),
    requestService: vi.fn(),
    autonomy: { value: true },
}));

// Intercept only provider SDKs and I/O boundaries. The real agent, provider
// adapter, tool dispatcher, autonomy gate and basket optimizer run unchanged.
vi.mock('openai', () => ({ default: class {
    chat = { completions: { create: fixtures.openai } };
} }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class {
    messages = { create: fixtures.anthropic };
} }));
vi.mock('@/lib/coco/memory', () => ({ loadCoCoMemoryContext: async () => '' }));
vi.mock('@/lib/coco/proactive', () => ({ getProactiveContext: async () => '' }));
vi.mock('@/lib/ai/budget', async importOriginal => ({
    ...await importOriginal<typeof import('@/lib/ai/budget')>(),
    enforceAiBudget: vi.fn(async () => undefined),
    recordAiUsage: vi.fn(async () => undefined),
}));
vi.mock('@/lib/operations/audit', async importOriginal => ({
    ...await importOriginal<typeof import('@/lib/operations/audit')>(),
    recordOperationEvent: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/lib/supermarket/catalog', async importOriginal => ({
    ...await importOriginal<typeof import('@/lib/supermarket/catalog')>(),
    comparePersistedSupermarkets: fixtures.comparePersistedSupermarkets,
    fetchSupermarketStorePolicies: fixtures.fetchSupermarketStorePolicies,
}));
vi.mock('@/lib/coco/residentActions', async importOriginal => ({
    ...await importOriginal<typeof import('@/lib/coco/residentActions')>(),
    requestServiceForUser: fixtures.requestService,
}));
vi.mock('@/lib/supabase/supabaseAdmin', () => {
    const db = {
        from(table: string) {
            const query = {
                select: () => query, eq: () => query, update: () => query,
                like: () => query, gte: () => query,
                maybeSingle: async () => ({
                    data: table === 'communities' ? { managed: true, coco_autonomy: fixtures.autonomy.value }
                        : table === 'profiles' ? { residence_verified: true } : null,
                    error: null,
                }),
                then(resolve: (value: { data: null; error: null; count: number }) => void) {
                    resolve({ data: null, error: null, count: 0 });
                },
            };
            return query;
        },
    };
    return { getSupabaseAdmin: () => db, supabaseAdmin: db };
});

const actor = {
    user_id: 'residente-sintetico', role: 'resident', channel: 'web',
    community_id: '2c7972a4-606e-40c3-a07b-dca92f700844',
};
const serviceInput = { provider_id: 'tecnico-sintetico', description: 'Revisar una llave que gotea' };
const usage = { input_tokens: 10, output_tokens: 5 };
type Provider = 'anthropic' | 'openai';

function propose(provider: Provider, name: string, input: Record<string, unknown>) {
    return provider === 'openai'
        ? { choices: [{ finish_reason: 'tool_calls', message: {
            content: null, tool_calls: [{ type: 'function', id: 'call_demo', function: { name, arguments: JSON.stringify(input) } }],
        } }] }
        : { stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 'toolu_demo', name, input }] };
}

function finish(provider: Provider) {
    const text = 'Revisa el resultado de la consulta.';
    return provider === 'openai'
        ? { choices: [{ finish_reason: 'stop', message: { content: text } }] }
        : { stop_reason: 'end_turn', usage, content: [{ type: 'text', text }] };
}

function item(store: string, term: string, price: number) {
    return { id: `${store}-${term}`, name: term, store, requestedTerm: term, price, lineTotal: price,
        quantity: 1, requestedQuantity: 1, packUnits: 1, suppliedQuantity: 1 };
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-openai');
    vi.stubEnv('ANTHROPIC_API_KEY', 'synthetic-anthropic');
    vi.stubEnv('COCO_CHAT_PROVIDER', 'auto');
    fixtures.autonomy.value = true;
    fixtures.requestService.mockResolvedValue({ success: true, message: 'Solicitud sintética registrada.' });
    fixtures.fetchSupermarketStorePolicies.mockResolvedValue([]);
    fixtures.comparePersistedSupermarkets.mockResolvedValue({
        comparisons: [
            { store: 'Jumbo', items: [item('Jumbo', 'arroz', 2000), item('Jumbo', 'yogur', 1600)] },
            { store: 'Lider', items: [item('Lider', 'arroz', 1000), item('Lider', 'yogur', 2400)] },
        ],
        alternativesByTerm: {},
    });
});
afterEach(() => vi.unstubAllEnvs());

describe.each(['anthropic', 'openai'] as const)('CoCo con %s simulado', provider => {
    const transport = fixtures[provider];
    const other = fixtures[provider === 'anthropic' ? 'openai' : 'anthropic'];
    beforeEach(() => vi.stubEnv('COCO_CHAT_PROVIDER', provider));

    it.each([{ budget: 3000, fits: true, overBy: 0 }, { budget: 2500, fits: false, overBy: 100 }])(
        'calcula la misma canasta con un presupuesto de $budget',
        async ({ budget, fits, overBy }) => {
            transport.mockResolvedValueOnce(propose(provider, 'optimize_shopping_list', {
                body: 'arroz, yogur', delivery_fee: 0, max_stores: 2, budget,
            })).mockResolvedValueOnce(finish(provider));

            await askCoCo('Compara arroz y yogur en dos tiendas; despacho $0.', null, actor);

            expect(other).not.toHaveBeenCalled();
            expect(transport).toHaveBeenCalledTimes(2);
            const first = transport.mock.calls[0][0];
            const names: string[] = first.tools.map((tool: { name?: string; function?: { name: string } }) => tool.name ?? tool.function?.name);
            expect(names).toContain('optimize_shopping_list');
            expect(names).not.toContain('add_unit_charge');
            const second = transport.mock.calls[1][0];
            const result = provider === 'openai' ? second.messages.at(-1) : second.messages.at(-1).content[0];
            expect(provider === 'openai' ? result.tool_call_id : result.tool_use_id)
                .toBe(provider === 'openai' ? 'call_demo' : 'toolu_demo');
            expect(JSON.parse(result.content)).toMatchObject({
                total: 2600, ahorro_vs_mejor_tienda_unica: 800,
                compras: [{ tienda: 'Jumbo' }, { tienda: 'Lider' }],
                presupuesto: { limite: budget, alcanza: fits, excede_por: overBy },
            });
            expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ provider }));
        },
    );

    it.each(['approve', 'reject', 'disabled'] as const)('controla la solicitud de servicio: %s', async mode => {
        transport.mockResolvedValueOnce(propose(provider, 'request_service', serviceInput))
            .mockResolvedValueOnce(finish(provider));
        const first = await askCoCo('Solicita una cotización a este técnico.', null, actor);
        expect(first.pendingActions).toEqual([expect.objectContaining({ name: 'request_service', input: serviceInput })]);
        expect(fixtures.requestService).not.toHaveBeenCalled();
        const action = first.pendingActions?.[0];
        if (!action) throw new Error('Faltó la tarjeta');
        fixtures.autonomy.value = mode !== 'disabled';
        const session: SessionData = { conversation: first.updatedHistory, user_context: actor };

        const resumed = await askCoCo('', session, actor, {
            resolutions: { [action.toolUseId]: mode === 'reject' ? 'rejected' : 'approved' },
        });
        expect(other).not.toHaveBeenCalled();
        if (mode === 'approve') {
            expect(fixtures.requestService).toHaveBeenCalledExactlyOnceWith(expect.anything(), actor.community_id, actor.user_id, actor.role, serviceInput);
            expect(resumed.reply).toContain('completada');
            expect(transport).toHaveBeenCalledTimes(2);
        } else {
            expect(fixtures.requestService).not.toHaveBeenCalled();
            expect(resumed.reply).toContain(mode === 'reject' ? 'rechazada' : 'apagó las acciones');
            expect(transport).toHaveBeenCalledTimes(mode === 'reject' ? 1 : 2);
        }
    });
});

it.each([['anthropic', 'openai'], ['openai', 'anthropic']] as const)(
    'conserva la tarjeta y el resultado al retomar de %s a %s',
    async (before, after) => {
        vi.stubEnv('COCO_CHAT_PROVIDER', before);
        fixtures[before].mockResolvedValueOnce(propose(before, 'request_service', serviceInput));
        const first = await askCoCo('Solicita una cotización a este técnico.', null, actor);
        const action = first.pendingActions?.[0];
        if (!action) throw new Error('Faltó la tarjeta');
        expect(fixtures.requestService).not.toHaveBeenCalled();

        vi.stubEnv('COCO_CHAT_PROVIDER', after);
        fixtures[after].mockResolvedValueOnce(finish(after));
        const session: SessionData = { conversation: first.updatedHistory, user_context: actor };
        const result = await askCoCo('', session, actor, { resolutions: { [action.toolUseId]: 'approved' } });
        expect(result.pendingActions).toBeUndefined();
        expect(fixtures.requestService).toHaveBeenCalledTimes(1);
        expect(fixtures[before]).toHaveBeenCalledTimes(1);
        expect(fixtures[after]).toHaveBeenCalledTimes(1);
        const messages = fixtures[after].mock.calls[0][0].messages;
        const toolResult = after === 'openai' ? messages.at(-1) : messages.at(-1).content[0];
        expect(after === 'openai' ? toolResult.tool_call_id : toolResult.tool_use_id).toBe(action.toolUseId);
        expect(JSON.parse(toolResult.content)).toMatchObject({ success: true });
    },
);

describe('Selección de proveedor', () => {
    it('en auto mantiene el respaldo de OpenAI a Anthropic en un 401', async () => {
        fixtures.openai.mockRejectedValueOnce({ status: 401 });
        fixtures.anthropic.mockResolvedValueOnce(finish('anthropic'));
        await askCoCo('Hola', null, actor);
        expect(fixtures.openai).toHaveBeenCalledTimes(1);
        expect(fixtures.anthropic).toHaveBeenCalledTimes(1);
    });

    it('en modo explícito no disfraza un error de un proveedor con la respuesta del otro', async () => {
        vi.stubEnv('COCO_CHAT_PROVIDER', 'openai');
        fixtures.openai.mockRejectedValueOnce({ status: 401 });
        await expect(askCoCo('Hola', null, actor)).rejects.toEqual({ status: 401 });
        expect(fixtures.anthropic).not.toHaveBeenCalled();
    });

    it('si falta la clave del proveedor elegido, no llama a ningún modelo', async () => {
        vi.stubEnv('COCO_CHAT_PROVIDER', 'anthropic');
        vi.stubEnv('ANTHROPIC_API_KEY', undefined);
        await expect(askCoCo('Hola', null, actor)).rejects.toThrow('Falta la credencial');
        expect(fixtures.anthropic).not.toHaveBeenCalled();
        expect(fixtures.openai).not.toHaveBeenCalled();
    });
});
