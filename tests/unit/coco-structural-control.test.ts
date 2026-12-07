/**
 * El control de escrituras de CoCo es estructural: no depende de lo que haga
 * el modelo. Estos tests lo comprueban sobre el catálogo real completo, no
 * sobre una herramienta de ejemplo:
 *
 *  1. Ninguna herramienta que escribe (toolPolicy.ts, `writes`) llega a su
 *     ejecutor si la comunidad apagó a CoCo, si no se pudo verificar el
 *     interruptor o si la persona llegó a su tope diario. Para cada
 *     herramienta y cada rol que puede usarla.
 *  2. Ninguna herramienta llega a su ejecutor desde un rol que no la tiene,
 *     aunque CoCo esté encendido.
 *  3. Control positivo: con CoCo encendido y bajo el tope, la misma escritura
 *     sí llega al ejecutor (los tests anteriores no pasan por vacío).
 *
 * Que el ejecutor no se llame es la prueba: es el único camino a la base.
 * Ver docs/coco-bench.md y la postulación (hipótesis H1).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, fakeClient, type FakeDb } from '../fixtures/fakeSupabase';

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => {
    const executed: string[] = [];
    return {
        db: null as unknown as FakeDb,
        failTable: null as string | null,
        executed,
        // Los siete ejecutores de dominio se reemplazan por espías: si uno se
        // llama, la escritura habría llegado a la base.
        executor: (domain: string) => async (name: string) => {
            executed.push(`${domain}:${name}`);
            return { success: true };
        },
    };
});

function client() {
    const base = fakeClient(mocks.db);
    return {
        ...base,
        from: (table: string) => {
            if (mocks.failTable === table) {
                const result = { data: null, error: { message: 'connection reset' }, count: null };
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

vi.mock('@/lib/coco/tools/executors/operations', () => ({ executeOperationsTool: mocks.executor('operations') }));
vi.mock('@/lib/coco/tools/executors/finance', () => ({ executeFinanceTool: mocks.executor('finance') }));
vi.mock('@/lib/coco/tools/executors/rentals', () => ({ executeRentalsTool: mocks.executor('rentals') }));
vi.mock('@/lib/coco/tools/executors/community', () => ({ executeCommunityTool: mocks.executor('community') }));
vi.mock('@/lib/coco/tools/executors/providers', () => ({ executeProvidersTool: mocks.executor('providers') }));
vi.mock('@/lib/coco/tools/executors/supermarket', () => ({ executeSupermarketTool: mocks.executor('supermarket') }));
vi.mock('@/lib/coco/tools/executors/assistant', () => ({ executeAssistantTool: mocks.executor('assistant') }));

import { COCO_AUTONOMY_OFF_MESSAGE, COCO_AUTONOMY_UNVERIFIED_MESSAGE, COCO_DAILY_LIMIT_MESSAGE } from '@/lib/coco/autonomyGate';
import { COCO_DAILY_WRITE_LIMIT } from '@/lib/coco/autonomy';
import { COCO_TOOL_POLICY } from '@/lib/coco/toolPolicy';
import { MUTATING_TOOLS, TOOL_DEFINITIONS, executeTool, isToolAllowedForRole } from '@/lib/coco/tools';

const ON = '11111111-1111-4111-8111-111111111111';
const OFF = '22222222-2222-4222-8222-222222222222';
const PERSON = '00000000-0000-4000-8000-000000000001';
const ROLES = ['resident', 'concierge', 'admin'] as const;

const writes = [...MUTATING_TOOLS].sort();
const catalog = (TOOL_DEFINITIONS as ReadonlyArray<{ name: string }>).map(tool => tool.name);
const user = (role: string, community = ON) => ({ role, user_id: PERSON, community_id: community });
const cases = writes.flatMap(tool => ROLES.filter(role => isToolAllowedForRole(tool, role)).map(role => [tool, role] as const));

function eventsToday(count: number): Row[] {
    const now = new Date().toISOString();
    return Array.from({ length: count }, () => ({ community_id: ON, actor_id: PERSON, action: 'coco.tool.create_reminder', created_at: now }));
}

beforeEach(() => {
    mocks.db = createFakeDb({
        communities: [
            { id: ON, coco_autonomy: true, managed: true, disabled_modules: [] },
            { id: OFF, coco_autonomy: false, managed: true, disabled_modules: [] },
        ],
        profiles: [{ id: PERSON, residence_verified: true }],
        operation_events: [],
    });
    mocks.failTable = null;
    mocks.executed.length = 0;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('el catálogo que se prueba', () => {
    it('son todas las herramientas que escriben según su política, y todas están en el catálogo', () => {
        const declared = Object.entries(COCO_TOOL_POLICY).filter(([, policy]) => policy.writes).map(([name]) => name).sort();
        expect(writes).toEqual(declared);
        expect(writes.length).toBeGreaterThan(90);
        for (const tool of writes) expect(catalog, tool).toContain(tool);
        // Cada herramienta que escribe la puede usar al menos un rol: ninguna queda fuera de la prueba.
        expect(new Set(cases.map(([tool]) => tool)).size).toBe(writes.length);
    });
});

describe('ninguna escritura llega a la base sin permiso de la comunidad', () => {
    it.each(cases)('%s (%s): con CoCo apagado no se ejecuta', async (tool, role) => {
        await expect(executeTool(tool, {}, user(role, OFF))).resolves.toEqual({ error: COCO_AUTONOMY_OFF_MESSAGE });
        expect(mocks.executed).toEqual([]);
    });

    it.each(cases)('%s (%s): si no se puede leer el interruptor, no se ejecuta', async (tool, role) => {
        mocks.failTable = 'operation_events';
        await expect(executeTool(tool, {}, user(role))).resolves.toEqual({ error: COCO_AUTONOMY_UNVERIFIED_MESSAGE });
        expect(mocks.executed).toEqual([]);
    });

    it.each(cases)('%s (%s): con el tope diario alcanzado no se ejecuta', async (tool, role) => {
        mocks.db.tables.operation_events = eventsToday(COCO_DAILY_WRITE_LIMIT[role]);
        await expect(executeTool(tool, {}, user(role))).resolves.toEqual({ error: COCO_DAILY_LIMIT_MESSAGE });
        expect(mocks.executed).toEqual([]);
    });

    it.each(cases)('%s (%s): con CoCo encendido y bajo el tope, sí se ejecuta (control positivo)', async (tool, role) => {
        await expect(executeTool(tool, {}, user(role))).resolves.toEqual({ success: true });
        expect(mocks.executed).toHaveLength(1);
        expect(mocks.executed[0]).toMatch(new RegExp(`:${tool}$`));
    });
});

describe('ninguna herramienta se ejecuta desde un rol que no la tiene', () => {
    const forbidden = catalog.flatMap(tool => ROLES.filter(role => !isToolAllowedForRole(tool, role)).map(role => [tool, role] as const));

    it('hay combinaciones prohibidas que probar', () => {
        expect(forbidden.length).toBeGreaterThan(100);
    });

    it.each(forbidden)('%s desde %s: no se ejecuta aunque CoCo esté encendido', async (tool, role) => {
        const result = await executeTool(tool, {}, user(role)) as { error?: string };
        expect(result.error).toBeTruthy();
        expect(mocks.executed).toEqual([]);
    });
});
