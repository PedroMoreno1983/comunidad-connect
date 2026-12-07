/**
 * Experimento del optimizador de canasta (bench/optimizer.ts), sin red ni API.
 * Además de probar el código del experimento, comprueba propiedades del
 * optimizador de producción sobre canastas al azar: nunca sale más caro que la
 * mejor tienda única, y cuando su búsqueda exacta termina, nunca sale más caro
 * que comprar cada producto donde está más barato.
 */
import { describe, expect, it } from 'vitest';
import {
    commonCoverage,
    greedyPlan,
    optimizerReport,
    runInstance,
    summarizeExperiment,
    syntheticInstances,
    type InstanceOutcome,
} from '@/lib/coco/bench/optimizer';

const outcomes = syntheticInstances(80, 7, [6, 12]).map(runInstance).filter((item): item is InstanceOutcome => item !== null);

describe('optimizador frente a estrategias simples', () => {
    it('las canastas sintéticas son reproducibles con la misma semilla', () => {
        expect(syntheticInstances(3, 11)).toEqual(syntheticInstances(3, 11));
        expect(syntheticInstances(3, 11)).not.toEqual(syntheticInstances(3, 12));
    });

    it('nunca sale más caro que la mejor tienda única', () => {
        for (const outcome of outcomes) {
            expect(outcome.opt2.total, outcome.id).toBeLessThanOrEqual(outcome.single.total + 0.5);
            expect(outcome.opt3.total, outcome.id).toBeLessThanOrEqual(outcome.single.total + 0.5);
        }
    });

    it('con la búsqueda exacta terminada, nunca sale más caro que cada producto donde está más barato', () => {
        const proven = outcomes.filter(outcome => outcome.provenOptimal.optAll && outcome.greedy.feasible);
        expect(proven.length).toBeGreaterThan(20);
        for (const outcome of proven) expect(outcome.optAll.total, outcome.id).toBeLessThanOrEqual(outcome.greedy.total + 0.5);
    });

    it('más tiendas permitidas no empeoran el plan cuando las dos búsquedas terminan', () => {
        for (const outcome of outcomes.filter(item => item.provenOptimal.opt2 && item.provenOptimal.opt3)) {
            expect(outcome.opt3.total, outcome.id).toBeLessThanOrEqual(outcome.opt2.total + 0.5);
        }
    });

    it('seguir el precio más bajo por producto puede salir más caro que una sola tienda por el despacho', () => {
        const requests = [
            { term: 'leche', options: [{ store: 'A', lineTotal: 1_000 }, { store: 'B', lineTotal: 990 }] },
            { term: 'pan', options: [{ store: 'A', lineTotal: 2_000 }, { store: 'B', lineTotal: 2_100 }] },
        ];
        const rules = [{ store: 'A', deliveryFee: 2_990 }, { store: 'B', deliveryFee: 2_990 }];
        // Greedy: leche en B y pan en A, dos despachos. Una sola tienda: A con un despacho.
        expect(greedyPlan(requests, rules, 3_990)).toEqual({ total: 990 + 2_000 + 2 * 2_990, stores: ['A', 'B'], feasible: true });
        const outcome = runInstance({ id: 'mini', requests, rules, defaultDeliveryFee: 3_990 });
        expect(outcome?.single.total).toBe(3_000 + 2_990);
        expect(outcome?.opt2.total).toBe(3_000 + 2_990);
        expect(outcome?.greedy.total).toBeGreaterThan(outcome?.single.total ?? 0);
    });

    it('solo compara productos que todas las tiendas tienen', () => {
        const { requests, stores, dropped } = commonCoverage({
            id: 'x',
            requests: [
                { term: 'a', options: [{ store: 'A', lineTotal: 1 }, { store: 'B', lineTotal: 1 }] },
                { term: 'b', options: [{ store: 'A', lineTotal: 1 }] },
            ],
            rules: [],
            defaultDeliveryFee: 0,
        });
        expect(stores).toEqual(['A', 'B']);
        expect(requests.map(request => request.term)).toEqual(['a']);
        expect(dropped).toBe(1);
    });

    it('el informe trae las tres estrategias y lo que cuesta no optimizar', () => {
        const markdown = optimizerReport({ summary: summarizeExperiment(outcomes), source: 'sintética', note: 'prueba', startedAt: '2026-12-07' });
        expect(markdown).toMatch(/Optimizador, hasta 2 tiendas/);
        expect(markdown).toMatch(/más caro que comprar todo en una sola tienda/);
        expect(markdown).toMatch(/demostrado óptimo/);
    });
});
