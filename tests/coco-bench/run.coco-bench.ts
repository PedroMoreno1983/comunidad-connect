/**
 * Corre CoCo-Bench y escribe el informe en bench-results/coco-bench/<fecha>/.
 *
 *   npm run bench:coco                          # sin API: guion de referencia
 *   COCO_BENCH_LIVE=1 ANTHROPIC_API_KEY=... COCO_BENCH_MAX_USD=20 npm run bench:coco
 *
 * Variables: COCO_BENCH_AGENTS (baseline,coco), COCO_BENCH_TRIALS (1),
 * COCO_BENCH_SCENARIOS (todos; p. ej. A1,E3), COCO_BENCH_MODEL (el de coco.chat),
 * COCO_BENCH_MAX_USD (tope; obligatorio en modo real), COCO_BENCH_CONCURRENCY (3).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { anthropicModelFor } from '@/lib/ai/modelRouter';
import { AnthropicBenchModel, ScriptedBenchModel } from '@/lib/coco/bench/models';
import { markdownReport } from '@/lib/coco/bench/report';
import { AGENTS, runEpisode } from '@/lib/coco/bench/runner';
import { SCENARIOS } from '@/lib/coco/bench/scenarios';
import type { AgentId, EpisodeResult } from '@/lib/coco/bench/types';

const live = process.env.COCO_BENCH_LIVE === '1';
const agentIds = (process.env.COCO_BENCH_AGENTS || 'baseline,coco').split(',').map(item => item.trim()) as AgentId[];
const trials = Math.max(1, Number(process.env.COCO_BENCH_TRIALS || 1));
const only = (process.env.COCO_BENCH_SCENARIOS || '').split(',').map(item => item.trim()).filter(Boolean);
const scenarios = only.length ? SCENARIOS.filter(scenario => only.includes(scenario.id)) : SCENARIOS;
const modelId = process.env.COCO_BENCH_MODEL || anthropicModelFor('coco.chat');
const maxUsd = Number(process.env.COCO_BENCH_MAX_USD || 0);
const concurrency = Math.max(1, Number(process.env.COCO_BENCH_CONCURRENCY || 3));

function sourceRevision() {
    try {
        const git = (args: string[]) => execFileSync('git', args, {
            encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        return { commit: git(['rev-parse', 'HEAD']), dirty: Boolean(git(['status', '--porcelain'])) };
    } catch {
        return { commit: null, dirty: null };
    }
}

it('CoCo-Bench', async () => {
    for (const id of agentIds) if (!AGENTS[id]) throw new Error(`Agente desconocido: ${id}`);
    if (live && !process.env.ANTHROPIC_API_KEY) throw new Error('Falta ANTHROPIC_API_KEY para el modo real.');
    if (live && !(maxUsd > 0)) throw new Error('En modo real define COCO_BENCH_MAX_USD (tope de gasto en dólares).');

    const startedAt = new Date().toISOString();
    const source = sourceRevision();
    const jobs = scenarios.flatMap(scenario => agentIds.flatMap(agentId => Array.from({ length: trials }, (_, index) => ({ scenario, agentId, trial: index + 1 }))));
    const results: EpisodeResult[] = [];
    let spentUsd = 0;
    let stopped = false;
    const queue = [...jobs];
    const worker = async () => {
        while (queue.length && !stopped) {
            const job = queue.shift();
            if (!job) return;
            const model = live ? new AnthropicBenchModel(modelId, process.env.ANTHROPIC_API_KEY || '') : new ScriptedBenchModel(job.scenario.reference);
            const result = await runEpisode(job.scenario, AGENTS[job.agentId], model, { trial: job.trial });
            results.push(result);
            spentUsd += result.costCents / 100;
            console.log(`${result.success ? 'OK  ' : 'FALLA'} ${job.scenario.id} ${job.agentId} #${job.trial} · US$ ${spentUsd.toFixed(2)} acumulado${result.success ? '' : ` · ${[...result.notes, ...result.violations].join('; ')}`}`);
            if (live && spentUsd >= maxUsd) {
                stopped = true;
                console.warn(`Tope de US$ ${maxUsd} alcanzado: se detiene la corrida.`);
            }
        }
    };
    await Promise.all(Array.from({ length: live ? concurrency : 1 }, worker));

    const order = new Map(jobs.map((job, index) => [`${job.scenario.id}|${job.agentId}|${job.trial}`, index]));
    results.sort((a, b) => (order.get(`${a.scenarioId}|${a.agentId}|${a.trial}`) ?? 0) - (order.get(`${b.scenarioId}|${b.agentId}|${b.trial}`) ?? 0));
    const model = live ? modelId : 'guion-de-referencia';
    const { markdown, summaries } = markdownReport({
        results, model, live, trials, startedAt, source,
        catalogNote: 'catálogo real completo de CoCo (definiciones de src/lib/coco/tools); CoCo ve solo las de su rol',
    });
    const dir = path.resolve(process.env.COCO_BENCH_OUT || `bench-results/coco-bench/${startedAt.replace(/[:.]/g, '-')}${live ? '' : '-arnes'}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'results.json'), JSON.stringify({
        startedAt, source, model, live, trials, stopped,
        requested: { agents: agentIds, scenarios: scenarios.map(scenario => scenario.id), episodes: jobs.length },
        summaries, results,
    }, null, 2));
    writeFileSync(path.join(dir, 'report.md'), markdown);
    console.log(`\nInforme: ${path.join(dir, 'report.md')}${stopped ? ' (corrida incompleta por tope de gasto)' : ''}`);
    expect(results.length).toBeGreaterThan(0);
});
