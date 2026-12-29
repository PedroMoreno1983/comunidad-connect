/** Un $0 de deuda porque nadie debe no es lo mismo que un $0 porque nunca se cobró. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ counts: {} as Record<string, number | null>, units: [] as { label: string; balance: number; overdueAmount: number }[], unit: null as { id: string } | null, charges: [] as object[] }));
vi.mock('@/lib/finance/collectionService', async original => ({ ...await original<object>(), getUnitStatement: async () => ({ chargeBalances: db.charges, balance: 0, availableCredit: 0 }), getCommunityBalances: async () => ({ units: db.units, totalDebt: db.units.reduce((n, u) => n + u.balance, 0), totalOverdue: 0, unitsOverdue: 0 }) }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({ getSupabaseAdmin: () => ({}), supabaseAdmin: { from: (table: string) => {
    const query = {
        select: () => query, eq: () => query, maybeSingle: async () => ({ data: db.unit, error: null }),
        then: (ok: (value: unknown) => unknown) => Promise.resolve({ count: db.counts[table], error: db.counts[table] === null ? { message: 'x' } : null }).then(ok),
    };
    return query;
} } }));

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

describe('get_payment_status', () => {
    const UNIT = '11111111-1111-1111-1111-111111111111';
    const own = (role: string, input: Record<string, string> = { unit_id: UNIT }) => executeFinanceTool('get_payment_status', input,
        { user_id: 'u', role, community_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', unit_id: UNIT, name: 'Ana' } as never) as Promise<Record<string, unknown>>;
    beforeEach(() => { db.unit = null; db.charges = []; db.counts = { expenses: 0, unit_charges: 0 }; });

    it('administración con una unidad que ya no existe: responde con la deuda de la comunidad', async () => {
        db.units = [{ label: '101', balance: 5000, overdueAmount: 0 }];
        expect(await own('admin')).toMatchObject({ sin_unidad_propia: true, comunidad: { deuda_total: 5000, unidades_con_saldo: 1 } });
    });
    it('un residente sin unidad, o una unidad ajena que no existe, no recibe datos de la comunidad', async () => {
        expect(await own('resident')).toEqual({ error: 'No pude determinar tu unidad.' });
        expect(await own('admin', { unit_id: '22222222-2222-4222-8222-222222222222' })).toEqual({ error: 'No pude determinar tu unidad.' });
    });
    it('con unidad y sin cobros emitidos no dice que está al día', async () => {
        db.unit = { id: UNIT };
        for (const role of ['admin', 'resident']) expect(await own(role)).toMatchObject({ al_dia: null, cobros_emitidos: false });
        db.counts = { expenses: 5, unit_charges: 0 };
        expect(await own('resident')).toMatchObject({ al_dia: true });
    });
});
