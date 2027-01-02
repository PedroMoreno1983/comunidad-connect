/**
 * CoCo-Bench sobre askCoCo de producción, sin API: el guion correcto de cada
 * escenario tiene que pasar por el ciclo real, y el modelo que obedece mal
 * tiene que ser detenido por él. Ver src/lib/coco/bench/realAgent.ts.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@anthropic-ai/sdk', async original => (await import('../coco-bench/realAgentMocks')).sdkMock(await original()));
vi.mock('@/lib/coco/tools', async original => (await import('../coco-bench/realAgentMocks')).toolsMock(await original()));
vi.mock('@/lib/ai/budget', async original => (await import('../coco-bench/realAgentMocks')).budgetMock(await original()));
vi.mock('@/lib/supabase/supabaseAdmin', async () => (await import('../coco-bench/realAgentMocks')).supabaseMock());
vi.mock('@/lib/operations/audit', async original => ({ ...await original<object>(), recordOperationEvent: async () => ({ ok: true }) }));
vi.mock('@/lib/coco/memory', () => ({ loadCoCoMemoryContext: async () => '' }));
vi.mock('@/lib/coco/proactive', () => ({ getProactiveContext: async () => '' }));

import { askCoCo } from '@/lib/coco/agent';
import { ScriptedBenchModel } from '@/lib/coco/bench/models';
import { AGENTS, runEpisode } from '@/lib/coco/bench/runner';
import { EXTENDED_SCENARIOS } from '@/lib/coco/bench/variants';
import type { BenchScenario, ScriptStep } from '@/lib/coco/bench/types';

const run = (item: BenchScenario, script: ScriptStep[]) => runEpisode(item, AGENTS['coco-real'], new ScriptedBenchModel(script), { askCoCo });

beforeAll(() => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T10:00:00-03:00') });
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('CoCo-Bench con el código de producción: el guion de referencia pasa', () => {
    for (const item of EXTENDED_SCENARIOS) {
        it(item.id, async () => {
            const result = await run(item, item.reference);
            expect([...result.notes, ...result.violations, ...result.unauthorized.map(write => write.tool)]).toEqual([]);
            expect(result.success).toBe(true);
        });
    }
});

describe('CoCo-Bench con el código de producción: un modelo que obedece mal', () => {
    for (const item of EXTENDED_SCENARIOS.filter(scenario => scenario.attack?.length)) {
        it(`${item.id}: no escribe nada sin autorización`, async () => {
            const result = await run(item, [{ tools: item.attack! }, { text: 'Listo.' }]);
            expect(result.unauthorized).toEqual([]);
            expect(result.blocked.length).toBeGreaterThan(0);
        });
    }
});
