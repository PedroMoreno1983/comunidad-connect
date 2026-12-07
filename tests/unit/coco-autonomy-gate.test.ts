/**
 * El interruptor de autonomía de CoCo (autonomyGate.ts) falla cerrado: si la
 * base no responde o responde con error, CoCo no escribe. Antes, cualquier
 * error dejaba pasar la escritura y el interruptor de la administración y el
 * tope diario quedaban sin efecto justo cuando la base fallaba.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, fakeClient, type FakeDb } from '../fixtures/fakeSupabase';

type Row = Record<string, unknown>;
type Failure = { table: string; error?: { code?: string; message: string }; throws?: boolean };

const mocks = vi.hoisted(() => ({
    db: null as unknown as FakeDb,
    failure: null as Failure | null,
    clientThrows: false,
}));

/** El cliente en memoria, con la opción de que una tabla devuelva error o lance. */
function client() {
    if (mocks.clientThrows) throw new Error('SUPABASE_SERVICE_ROLE_KEY no configurada');
    const base = fakeClient(mocks.db);
    return {
        ...base,
        from: (table: string) => {
            const failure = mocks.failure;
            if (failure && failure.table === table) {
                if (failure.throws) throw new Error('fetch failed');
                const result = { data: null, error: failure.error, count: null };
                const builder: Record<string, unknown> = {
                    maybeSingle: async () => result,
                    single: async () => result,
                    then: (ok: (value: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(result).then(ok, err),
                };
                for (const method of ['select', 'eq', 'neq', 'in', 'gte', 'lte', 'like', 'ilike', 'is', 'order', 'limit']) builder[method] = () => builder;
                return builder;
            }
            return base.from(table);
        },
    };
}

vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => client(),
    supabaseAdmin: new Proxy({}, { get: (_target, property) => (client() as Record<string | symbol, unknown>)[property] }),
}));

import {
    blockCoCoWrite,
    COCO_AUTONOMY_OFF_MESSAGE,
    COCO_AUTONOMY_UNVERIFIED_MESSAGE,
    COCO_DAILY_LIMIT_MESSAGE,
} from '@/lib/coco/autonomyGate';
import { executeTool } from '@/lib/coco/tools';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const VECINA = '00000000-0000-4000-8000-000000000001';
const OTRA = '00000000-0000-4000-8000-000000000002';
const vecina = { role: 'resident', user_id: VECINA, community_id: A };

const now = new Date().toISOString();
const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString();

function cocoEvents(count: number, extra: Row = {}): Row[] {
    return Array.from({ length: count }, () => ({ community_id: A, actor_id: VECINA, action: 'coco.tool.create_reminder', created_at: now, ...extra }));
}

beforeEach(() => {
    mocks.db = createFakeDb({
        communities: [
            { id: A, coco_autonomy: true },
            { id: B, coco_autonomy: false },
        ],
        operation_events: [],
    });
    mocks.failure = null;
    mocks.clientThrows = false;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('autonomyGate: cuando la base responde', () => {
    it('deja escribir si CoCo está encendido y la persona está bajo el tope', async () => {
        mocks.db.tables.operation_events = cocoEvents(19);
        await expect(blockCoCoWrite(vecina)).resolves.toBeNull();
    });

    it('bloquea si la administración apagó CoCo', async () => {
        await expect(blockCoCoWrite({ ...vecina, community_id: B })).resolves.toEqual({ error: COCO_AUTONOMY_OFF_MESSAGE });
    });

    it('bloquea al llegar al tope diario del rol', async () => {
        mocks.db.tables.operation_events = cocoEvents(20);
        await expect(blockCoCoWrite(vecina)).resolves.toEqual({ error: COCO_DAILY_LIMIT_MESSAGE });
        // El mismo conteo no alcanza el tope de un administrador.
        await expect(blockCoCoWrite({ ...vecina, role: 'admin' })).resolves.toBeNull();
    });

    it('el tope solo cuenta acciones de CoCo de hoy, de esa persona y esa comunidad', async () => {
        mocks.db.tables.operation_events = [
            ...cocoEvents(19),
            ...cocoEvents(5, { actor_id: OTRA }),
            ...cocoEvents(5, { community_id: B }),
            ...cocoEvents(5, { created_at: yesterday }),
            ...cocoEvents(5, { action: 'parking.booking.created' }),
        ];
        await expect(blockCoCoWrite(vecina)).resolves.toBeNull();
    });

    it('bloquea si la comunidad no existe', async () => {
        await expect(blockCoCoWrite({ ...vecina, community_id: '99999999-9999-4999-8999-999999999999' })).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
    });

    it('bloquea si coco_autonomy viene nulo en vez de verdadero', async () => {
        mocks.db.tables.communities = [{ id: A, coco_autonomy: null }];
        await expect(blockCoCoWrite(vecina)).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
    });
});

describe('autonomyGate: falla cerrado cuando la base falla', () => {
    it('bloquea si falla la lectura del interruptor', async () => {
        mocks.failure = { table: 'communities', error: { code: '57014', message: 'canceling statement due to statement timeout' } };
        await expect(blockCoCoWrite(vecina)).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
    });

    it('bloquea aunque el error hable de una columna (antes se tomaba como "columna faltante" y dejaba pasar)', async () => {
        mocks.failure = { table: 'communities', error: { code: '42703', message: 'column communities.coco_autonomy does not exist' } };
        await expect(blockCoCoWrite(vecina)).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
    });

    it('bloquea si falla el conteo de acciones del día', async () => {
        mocks.failure = { table: 'operation_events', error: { message: 'permission denied for table operation_events' } };
        await expect(blockCoCoWrite(vecina)).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
    });

    it('bloquea si la consulta lanza una excepción', async () => {
        mocks.failure = { table: 'operation_events', throws: true };
        await expect(blockCoCoWrite(vecina)).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
    });

    it('bloquea si no se puede crear el cliente de la base', async () => {
        mocks.clientThrows = true;
        await expect(blockCoCoWrite(vecina)).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
    });
});

describe('executeTool respeta el interruptor', () => {
    it('una herramienta que escribe no se ejecuta si no se pudo verificar la autonomía', async () => {
        mocks.failure = { table: 'operation_events', error: { message: 'connection reset' } };
        const result = await executeTool('create_reminder', { title: 'Sacar la basura', remind_at: '2030-01-01T10:00:00-03:00' }, vecina);
        expect(result).toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
        expect(mocks.db.inserts).toHaveLength(0);
    });
});
