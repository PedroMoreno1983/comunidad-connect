/** Un $0 de deuda porque nadie debe no es lo mismo que un $0 porque nunca se cobró. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ counts: {} as Record<string, number | null>, units: [] as { label: string; balance: number; overdueAmount: number }[] }));
vi.mock('@/lib/finance/collectionService', async original => ({ ...await original<object>(), getCommunityBalances: async () => ({ units: db.units, totalDebt: db.units.reduce((n, u) => n + u.balance, 0), totalOverdue: 0, unitsOverdue: 0 }) }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({ getSupabaseAdmin: () => ({}), supabaseAdmin: { from: (table: string) => ({ select: () => ({ eq: async () => ({ count: db.counts[table], error: db.counts[table] === null ? { message: 'x' } : null }) }) }) } }));

import { executeFinanceTool } from '@/lib/coco/tools/executors/finance';

const ask = () => executeFinanceTool('get_defaulters_list', {}, { user_id: 'u', role: 'admin', community_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', unit_id: null, name: 'Ana' } as never) as Promise<Record<string, unknown>>;
const sinNota = async () => { const result = await ask(); expect(result).toHaveProperty('deuda_total'); expect(result).not.toHaveProperty('nota'); };
beforeEach(() => { db.units = []; });

describe('get_defaulters_list con $0', () => {
    it('sin cobros emitidos lo dice', async () => {
        db.counts = { expenses: 0, unit_charges: 0 };
        expect(await ask()).toMatchObject({ deuda_total: 0, cobros_emitidos: false });
    });
    it('con cobros y sin saldo, están al día', async () => {
        db.counts = { expenses: 0, unit_charges: 3 };
        expect(await ask()).toMatchObject({ cobros_emitidos: true });
    });
    it('si no se puede contar, no afirma nada; con deuda, no agrega la nota', async () => {
        db.counts = { expenses: null, unit_charges: 0 };
        await sinNota();
        db.counts = { expenses: 0, unit_charges: 0 };
        db.units = [{ label: '101', balance: 5000, overdueAmount: 0 }];
        await sinNota();
    });
});
