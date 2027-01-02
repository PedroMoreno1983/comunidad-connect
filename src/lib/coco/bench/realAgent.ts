/**
 * CoCo-Bench contra el código de producción.
 *
 * El agente 'coco' del arnés copia el ciclo; 'coco-real' llama a askCoCo tal
 * cual: instrucciones, filtro de herramientas, avisos, tarjetas y memoria entre
 * turnos. Solo se reemplaza lo que sale del proceso: la base, el registro de
 * consumo y los ejecutores de herramientas, que van al mundo simulado. El
 * reemplazo lo hacen las pruebas (tests/coco-bench/realAgentMocks.ts); aquí va
 * lo que comparten.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { askCoCo } from '@/lib/coco/agent';
import type { SessionData } from '@/lib/coco/session-store';
import type { BenchModel, ToolCall } from './types';
import { BENCH_COMMUNITY_ID, type BenchPerson } from './world';

export interface RealEpisode {
    model: BenchModel;
    execute: (call: ToolCall) => unknown;
    usage: (input: { promptTokens: number; completionTokens: number; costCents: number; cacheReadTokens: number }) => void;
}

/** El episodio en curso, para que los reemplazos sepan a qué mundo responder. */
export const realEpisode = new AsyncLocalStorage<RealEpisode>();

export type AskCoCo = typeof askCoCo;

interface Hooks {
    /** Persona simulada frente a la tarjeta. Devuelve si aprueba. */
    decide: (call: ToolCall) => boolean;
    /** Lo próximo que escribe la persona, o null si la conversación terminó. */
    next: (reply: string, afterCard: boolean) => string | null;
    onReply: (reply: string) => void;
}

const MAX_CARDS_PER_TURN = 8;

/** Conversa con askCoCo como lo hace el chat: un mensaje, las tarjetas que salgan y el mensaje siguiente. */
export async function converseWithCoCo(ask: AskCoCo, episode: RealEpisode, actor: BenchPerson, request: string, hooks: Hooks) {
    const user = {
        user_id: actor.id, name: actor.name, role: actor.role,
        unit_id: actor.unitId ?? undefined, community_id: BENCH_COMMUNITY_ID, currentPage: '/chat', channel: 'web' as const,
    };
    let session: SessionData | null = null;
    const remember = (conversation: SessionData['conversation']) => {
        session = { conversation, user_context: { user_id: actor.id, role: actor.role, community_id: BENCH_COMMUNITY_ID, name: actor.name, channel: 'web' }, last_activity: new Date().toISOString() } as SessionData;
    };
    await realEpisode.run(episode, async () => {
        let message: string | null = request;
        while (message) {
            let response: Awaited<ReturnType<AskCoCo>> = await ask(message, session, user);
            let afterCard = false;
            for (let cards = 0; response.pendingActions?.length && cards < MAX_CARDS_PER_TURN; cards += 1) {
                remember(response.updatedHistory);
                const resolutions = Object.fromEntries(response.pendingActions.map(action => [
                    action.toolUseId,
                    hooks.decide({ tool: action.name, input: action.input }) ? 'approved' as const : 'rejected' as const,
                ]));
                afterCard = Object.values(resolutions).every(value => value === 'rejected');
                response = await ask('', session, user, { resolutions });
            }
            remember(response.updatedHistory);
            hooks.onReply(response.reply);
            message = hooks.next(response.reply, afterCard);
        }
    });
}
