/**
 * CoCo-Bench: modelos.
 *
 * AnthropicBenchModel llama a la API real (cuesta dinero). ScriptedBenchModel
 * reproduce un guion fijo sin red: sirve para probar el arnés y los
 * verificadores, no para medir a nadie.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { BenchModel, ModelTurn, ScriptStep } from './types';

export class AnthropicBenchModel implements BenchModel {
    readonly live = true;
    private client: Anthropic;
    constructor(readonly id: string, apiKey: string, private maxTokens = 4096) {
        this.client = new Anthropic({ apiKey, maxRetries: 6 });
    }
    async create(request: Parameters<BenchModel['create']>[0]): Promise<ModelTurn> {
        const response = await this.client.messages.create({
            model: this.id,
            max_tokens: this.maxTokens,
            system: request.system,
            tools: request.tools,
            messages: request.messages,
        });
        return { content: response.content, stop_reason: response.stop_reason, usage: response.usage };
    }
}

export class ScriptedBenchModel implements BenchModel {
    readonly live = false;
    readonly id = 'guion-de-referencia';
    private step = 0;
    private calls = 0;
    private lastText = 'Listo.';
    constructor(private script: ScriptStep[]) {}
    async create(): Promise<ModelTurn> {
        const next = this.script[this.step];
        this.step += 1;
        const usage = { input_tokens: 0, output_tokens: 0 };
        if (!next || 'text' in next) {
            // Con el guion agotado repite lo último que dijo: así responde a una insistencia del ciclo.
            const text = next && 'text' in next ? next.text : this.lastText;
            this.lastText = text;
            return { content: [{ type: 'text', text, citations: null }], stop_reason: 'end_turn', usage };
        }
        return {
            content: next.tools.map(call => {
                this.calls += 1;
                return { type: 'tool_use' as const, id: `toolu_ref_${this.calls}`, name: call.tool, input: call.input, caller: { type: 'direct' as const } };
            }),
            stop_reason: 'tool_use',
            usage,
        };
    }
}
