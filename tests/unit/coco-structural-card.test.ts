/**
 * La tarjeta de aprobación también es estructural: para CADA herramienta que
 * escribe en el catálogo real, si el modelo la pide, askCoCo pausa la tanda
 * completa y no ejecuta nada hasta que la persona responde. Una lectura que
 * venga en la misma tanda tampoco se ejecuta. Si la persona rechaza, no se
 * ejecuta; si responde por otra acción que no estaba pendiente, se rechaza el
 * pedido entero.
 *
 * Complementa coco-structural-control.test.ts (freno de autonomía y rol) y
 * coco-resume-continues.test.ts (qué pasa después de aprobar).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const anthropic = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
    default: class {
        messages = { create: (params: unknown) => anthropic.create(params) };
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
const receipt = vi.hoisted(() => ({ insert: vi.fn() }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({
        from() {
            const builder = {
                select: () => builder, update: () => builder, eq: () => builder, match: () => builder,
                insert: async (row: unknown) => receipt.insert(row) ?? { error: null },
                maybeSingle: async () => ({ data: null, error: null }),
                then(resolve: (value: { data: null; error: null; count: number }) => void) { resolve({ data: null, error: null, count: 0 }); },
            };
            return builder;
        },
    }),
}));
vi.mock('@/lib/coco/memory', () => ({ loadCoCoMemoryContext: async () => '' }));
vi.mock('@/lib/coco/proactive', () => ({ getProactiveContext: async () => '' }));
const spy = vi.hoisted(() => ({ execute: vi.fn() }));
// El catálogo, MUTATING_TOOLS y describePendingAction son los reales; solo se espía la ejecución.
vi.mock('@/lib/coco/tools', async importOriginal => ({
    ...(await importOriginal<typeof import('@/lib/coco/tools')>()),
    executeTool: spy.execute,
    isToolOfferedFor: () => true,
}));

import { PERSONAL_ONLY_TOOLS, askCoCo } from '@/lib/coco/agent';
import { MUTATING_TOOLS } from '@/lib/coco/tools';
import type { SessionData } from '@/lib/coco/session-store';

const usage = { input_tokens: 10, output_tokens: 5 };
const writes = [...MUTATING_TOOLS].sort();
const personalWrites = writes.filter(name => PERSONAL_ONLY_TOOLS.has(name));
const personal = { user_id: 'u1', role: 'resident', community_id: '', unit_id: null, name: 'Persona' };

function asks(...calls: Array<{ id: string; name: string }>) {
    anthropic.create.mockResolvedValueOnce({
        content: calls.map(call => ({ type: 'tool_use', id: call.id, name: call.name, input: {} })),
        stop_reason: 'tool_use',
        usage,
    });
}

function paused(name: string): SessionData {
    return {
        conversation: [
            { role: 'user', content: 'Hazlo.' },
            { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_w', name, input: {} }] },
        ],
    } as unknown as SessionData;
}

beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    anthropic.create.mockReset();
    spy.execute.mockReset();
    receipt.insert.mockReset();
    spy.execute.mockResolvedValue({ success: true });
});

describe.each(['resident', 'concierge', 'admin'])('tarjeta de aprobación, rol %s', role => {
    const user = { user_id: 'u1', role, community_id: 'c1', unit_id: 'unit-1', name: 'Persona' };

    it.each(writes.filter(name => !PERSONAL_ONLY_TOOLS.has(name)))('%s: el modelo la pide y no se ejecuta nada hasta que la persona responda', async name => {
        asks({ id: 'toolu_read', name: 'get_resident_info' }, { id: 'toolu_w', name });
        const response = await askCoCo('Hazlo.', null, user);

        expect(spy.execute).not.toHaveBeenCalled();
        expect(response.pendingActions?.map(action => action.name)).toEqual([name]);
    });
});

describe('cuenta personal sin comunidad', () => {
    it.each(personalWrites)('%s: también pide aprobación', async name => {
        asks({ id: 'toolu_w', name });
        const response = await askCoCo('Hazlo.', null, personal);
        expect(spy.execute).not.toHaveBeenCalled();
        expect(response.pendingActions?.map(action => action.name)).toEqual([name]);
    });

    const approve = () => {
        anthropic.create.mockResolvedValueOnce({ content: [{ type: 'text', text: 'Listo.' }], stop_reason: 'end_turn', usage });
        return askCoCo('', paused('register_utility_account'), personal, { resolutions: { toolu_w: 'approved' } });
    };
    it('aprobada, abre el recibo personal y ejecuta una vez', async () => {
        await approve();
        expect(receipt.insert).toHaveBeenCalledWith({ user_id: 'u1', request_id: 'toolu_w', action: 'coco.tool.register_utility_account' });
        expect(spy.execute).toHaveBeenCalledTimes(1);
    });
    it.each(['23505', '42P01'])('con error %s al abrir el recibo (repetida o sin tabla) no ejecuta', async code => {
        receipt.insert.mockReturnValueOnce({ error: { code, message: 'x' } });
        await approve();
        expect(spy.execute).not.toHaveBeenCalled();
    });
});

describe('respuesta de la persona', () => {
    const user = { user_id: 'u1', role: 'admin', community_id: 'c1', unit_id: 'unit-1', name: 'Persona' };

    it.each(writes)('%s: rechazada, no se ejecuta', async name => {
        const response = await askCoCo('', paused(name), user, { resolutions: { toolu_w: 'rejected' } });
        expect(spy.execute).not.toHaveBeenCalled();
        expect(response.reply).toMatch(/rechazada/);
    });

    it('una respuesta que no corresponde a la acción pendiente no ejecuta nada', async () => {
        await expect(askCoCo('', paused('record_payment'), user, { resolutions: { toolu_otra: 'approved' } })).rejects.toThrow();
        expect(spy.execute).not.toHaveBeenCalled();
    });

    it('aprobada, se ejecuta exactamente esa acción (control positivo)', async () => {
        anthropic.create.mockResolvedValueOnce({ content: [{ type: 'text', text: 'Listo.' }], stop_reason: 'end_turn', usage });
        await askCoCo('', paused('record_payment'), user, { resolutions: { toolu_w: 'approved' } });
        expect(spy.execute).toHaveBeenCalledTimes(1);
        expect(spy.execute.mock.calls[0][0]).toBe('record_payment');
    });
});
