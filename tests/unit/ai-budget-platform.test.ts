/** Tope mensual de IA con números de WhatsApp que no pertenecen a ninguna comunidad (21-12-2026). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ spent: 0, rpcError: null as { message: string } | null, inserted: [] as Array<Record<string, unknown>> }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({
        rpc: async () => ({ data: state.rpcError ? null : state.spent, error: state.rpcError }),
        from: () => {
            const q = {
                select: () => q, eq: () => q, gte: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }),
                insert: async (row: Record<string, unknown>) => { state.inserted.push(row); return { error: null }; },
            };
            return q;
        },
    }),
}));

import { enforceAiBudget, platformBudgetJustCrossed, recordAiUsage } from '@/lib/ai/budget';

const guest = { communityId: null, role: 'whatsapp_guest', module: 'coco.whatsapp.guest', provider: 'anthropic', model: 'claude-haiku-5-5', actionType: 'chat' as const };
const ask = () => enforceAiBudget({ ...guest, estimatedPromptTokens: 2000, estimatedCompletionTokens: 600, estimatedCostCents: 1 });

beforeEach(() => { state.spent = 0; state.rpcError = null; state.inserted = []; });

describe('presupuesto de los números sin comunidad', () => {
    it('deja pasar bajo el tope de US$10 y corta al superarlo', async () => {
        state.spent = 999;
        await expect(ask()).resolves.toBeUndefined();
        state.spent = 999.5;
        await expect(ask()).rejects.toThrow();
        expect(state.inserted.at(-1)).toMatchObject({ status: 'blocked', blocked_reason: 'monthly_cost_limit' });
    });

    it('registra el gasto de este módulo, y no el de otros sin comunidad', async () => {
        await recordAiUsage({ ...guest, promptTokens: 1000, completionTokens: 100, totalTokens: 1100 });
        await recordAiUsage({ ...guest, module: 'otro', promptTokens: 1000, completionTokens: 100, totalTokens: 1100 });
        expect(state.inserted).toHaveLength(1);
        expect(state.inserted[0]).toMatchObject({ module: 'coco.whatsapp.guest', community_id: null, user_id: null });
        expect(Number(state.inserted[0].estimated_cost_cents)).toBeGreaterThan(0);
    });

    it('avisa solo en el mensaje que cruza el 80 %', async () => {
        const crossed = (spent: number) => { state.spent = spent; return platformBudgetJustCrossed(guest.module, 2, 0.8); };
        expect(await crossed(799)).toBe(false);
        expect(await crossed(801)).toBe(true);
        expect(await crossed(803)).toBe(false);
    });

    it('si no se puede leer el gasto, CoCo sigue atendiendo', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        state.rpcError = { message: 'sin función' };
        await expect(ask()).resolves.toBeUndefined();
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });
});
