import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { runDueRoutines } from '@/lib/coco/routineRunner';

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({ getSupabaseAdmin: () => ({ from, rpc }) }));

const due = '2026-12-07T12:00:00.000Z';
const now = '2026-12-07T12:05:00.000Z';
const next = '2026-12-08T12:00:00.000Z';
const routine = '10000000-0000-4000-8000-000000000001';
const recipient = '10000000-0000-4000-8000-000000000002';
const community = '10000000-0000-4000-8000-000000000003';
const migration = 'supabase/migrations/20261207033500_coco_routine_delivery.sql';

function queryMock(result: object) {
    const resultPromise = Promise.resolve(result);
    return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        lte: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        then: resultPromise.then.bind(resultPromise),
    };
}

function setup(snapshotError = false) {
    from.mockReset().mockImplementation((table: string) => {
        if (table === 'coco_routines') return queryMock({
            error: null,
            data: [{ id: routine, community_id: community, instruction: 'mándame el resumen',
                cadence: 'daily', weekday: null, day_of_month: null, time_local: '09:00', next_run_at: due }],
        });
        if (table === 'assemblies') return queryMock(snapshotError
            ? { error: { code: 'unavailable' }, count: null }
            : { error: null, count: 2 });
        if (table === 'bookings') return queryMock({ error: null, count: 0 });
        throw new Error(`Tabla inesperada: ${table}`);
    });
    rpc.mockReset();
}

describe('entrega de rutinas desde el scheduler', () => {
    it('no convierte una consulta fallida en cero eventos ni consume el turno', async () => {
        setup(true);
        expect(await runDueRoutines(new Date(now))).toEqual({ ran: [], pendingRetry: 1 });
        expect(rpc).not.toHaveBeenCalled();
    });

    it('distingue si falló el aviso, si otro intento lo terminó o si lo entregó', async () => {
        setup();
        rpc.mockResolvedValueOnce({ error: { code: 'failed' }, data: null })
            .mockResolvedValueOnce({ error: null, data: false })
            .mockResolvedValueOnce({ error: null, data: true });
        expect(await runDueRoutines(new Date(now))).toEqual({ ran: [], pendingRetry: 1 });
        expect(await runDueRoutines(new Date(now))).toEqual({ ran: [], pendingRetry: 0 });
        expect(await runDueRoutines(new Date(now))).toEqual({ ran: [routine], pendingRetry: 0 });
        expect(rpc).toHaveBeenLastCalledWith('complete_coco_routine_delivery', expect.objectContaining({
            p_routine_id: routine,
            p_expected_run_at: due,
            p_run_at: now,
            p_next_run_at: next,
            p_body: expect.stringContaining('2 asambleas'),
        }));
    });
});

describe('transacción de entregas de CoCo en PostgreSQL', () => {
    const db = new PGlite();

    beforeAll(async () => {
        await db.exec(`
            CREATE ROLE anon;
            CREATE ROLE authenticated;
            CREATE ROLE service_role;
            CREATE TABLE public.coco_routines (
                id uuid PRIMARY KEY, community_id uuid NOT NULL, created_by uuid,
                status text NOT NULL, next_run_at timestamptz NOT NULL,
                last_run_at timestamptz, updated_at timestamptz
            );
            CREATE TABLE public.notifications (
                user_id uuid NOT NULL, community_id uuid NOT NULL, type text NOT NULL,
                category text NOT NULL, title text NOT NULL,
                body text CHECK (body <> 'insert-fallido'), link text, read boolean
            );
            GRANT SELECT, UPDATE ON public.coco_routines TO service_role;
            GRANT INSERT ON public.notifications TO service_role;
        `);
        await db.exec(readFileSync(migration, 'utf8'));
    });
    afterAll(async () => { await db.close(); });

    it('revierte si no hay aviso; si se reintenta, entrega exactamente uno al dueño del turno', async () => {
        await db.query('INSERT INTO public.coco_routines VALUES ($1,$2,$3,\'active\',$4,NULL,NULL)',
            [routine, community, recipient, due]);
        const call = (body: string) => db.query<{ delivered: boolean }>(
            'SELECT public.complete_coco_routine_delivery($1,$2,$3,$4,$5) AS delivered',
            [routine, due, now, next, body],
        );
        await db.exec('SET ROLE authenticated');
        try {
            await expect(call('sin permiso')).rejects.toThrow(/permission denied/);
        } finally {
            await db.exec('RESET ROLE');
        }
        await db.exec('SET ROLE service_role');
        try {
            await expect(call('insert-fallido')).rejects.toThrow(/check constraint/);
            const before = await db.query<{ advanced: boolean; last_run_at: string | null }>(
                'SELECT next_run_at <> $1::timestamptz AS advanced, last_run_at FROM public.coco_routines',
                [due],
            );
            expect(before.rows).toEqual([{ advanced: false, last_run_at: null }]);
            const attempts = await Promise.all([call('resumen'), call('resumen')]);
            expect(attempts.map(result => result.rows[0].delivered).sort()).toEqual([false, true]);
        } finally {
            await db.exec('RESET ROLE');
        }
        const alerts = await db.query('SELECT user_id, community_id, category, body FROM public.notifications');
        expect(alerts.rows).toEqual([{ user_id: recipient, community_id: community, category: 'coco_routine', body: 'resumen' }]);
    });
});
