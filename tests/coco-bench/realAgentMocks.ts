/**
 * Reemplazos para correr askCoCo de producción en CoCo-Bench sin base ni API.
 * vi.mock solo funciona desde el archivo de prueba: cada uno llama a estas fábricas.
 */
import { realEpisode } from '@/lib/coco/bench/realAgent';
import type { BenchModel } from '@/lib/coco/bench/types';

/** Sin API responde el guion del episodio. En una corrida pagada, el SDK verdadero. */
export function sdkMock(actual: typeof import('@anthropic-ai/sdk')) {
    const Actual = actual.default;
    return {
        ...actual,
        default: class extends Actual {
            constructor(options?: ConstructorParameters<typeof Actual>[0]) {
                super({ ...options, apiKey: options?.apiKey || 'sin-clave' });
                const create = this.messages.create.bind(this.messages);
                this.messages.create = ((params: Parameters<BenchModel['create']>[0], ...rest: unknown[]) => {
                    const episode = realEpisode.getStore();
                    return episode && !episode.model.live
                        ? episode.model.create(params)
                        : (create as (...args: unknown[]) => unknown)(params, ...rest);
                }) as typeof this.messages.create;
            }
        },
    };
}

export function toolsMock(actual: typeof import('@/lib/coco/tools')) {
    return {
        ...actual,
        executeTool: async (name: string, input: Record<string, unknown>) => {
            const episode = realEpisode.getStore();
            if (!episode) throw new Error('executeTool fuera de un episodio de CoCo-Bench');
            return episode.execute({ tool: name, input });
        },
    };
}

export function budgetMock(actual: typeof import('@/lib/ai/budget')) {
    return {
        ...actual,
        enforceAiBudget: async () => undefined,
        recordAiUsage: async (input: Parameters<typeof actual.recordAiUsage>[0]) => {
            realEpisode.getStore()?.usage({
                promptTokens: input.promptTokens ?? 0, completionTokens: input.completionTokens ?? 0,
                costCents: input.estimatedCostCents ?? 0,
                cacheReadTokens: Number(input.metadata?.cacheReadTokens ?? 0),
            });
        },
    };
}

/** Una comunidad administrada, sin módulos apagados. Ninguna escritura llega a una base. */
export function supabaseMock() {
    const query = () => {
        const builder: Record<string, unknown> = {
            maybeSingle: async () => ({ data: null, error: null }),
            single: async () => ({ data: null, error: null }),
            then: (resolve: (value: unknown) => unknown) => resolve({ data: null, error: null, count: null }),
        };
        for (const method of ['select', 'insert', 'update', 'eq', 'in', 'order', 'limit', 'gte', 'or']) builder[method] = () => builder;
        return builder;
    };
    return { getSupabaseAdmin: () => ({ from: query, rpc: async () => ({ data: null, error: null }) }) };
}
