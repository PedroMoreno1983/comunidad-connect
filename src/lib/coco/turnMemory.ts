/**
 * Lo que CoCo consultó e hizo en los últimos turnos (29-12-2026).
 *
 * Antes la sesión guardaba solo el texto final de cada turno: las llamadas a
 * herramientas y sus resultados se perdían. Ante "resérvame el segundo", el
 * modelo ya no tenía el identificador de la opción que él mismo había mostrado
 * y volvía a buscar, preguntaba de nuevo o se equivocaba. CoCo-Bench no lo
 * detectaba, porque su arnés sí conserva los resultados entre turnos.
 *
 * Los turnos con bloques (tool_use / tool_result) no se muestran en el chat:
 * la interfaz y los informes leen solo los turnos de texto.
 */
import type { ConversationMessage } from './session-store';

/** Turnos de la persona cuyo detalle de herramientas se conserva. */
export const TRACE_TURNS = 2;
/** Un resultado más largo se recorta: basta para referirse a él. */
export const TRACE_RESULT_MAX_CHARS = 6_000;
/** Pasado este tiempo, el dato puede haber cambiado: se vuelve a consultar. */
export const TRACE_MAX_AGE_MS = 30 * 60_000;

type Block = { type?: string; id?: string; tool_use_id?: string; content?: unknown; [key: string]: unknown };

function blocksOf(message: ConversationMessage | undefined): Block[] {
    return message && Array.isArray(message.content) ? message.content as Block[] : [];
}

function hasBlock(message: ConversationMessage | undefined, type: string) {
    return blocksOf(message).some(block => block.type === type);
}

/** Parte de una llamada a herramientas (la llamada o su resultado), no de lo conversado. */
export function isTraceMessage(message: ConversationMessage): boolean {
    return hasBlock(message, 'tool_use') || hasBlock(message, 'tool_result');
}

/** Quita credenciales (enlaces que se muestran una sola vez) y recorta lo largo. */
function storableResult(content: unknown): string {
    const text = typeof content === 'string' ? content : JSON.stringify(content ?? null);
    let safe = text;
    if (text.includes('"credential"')) {
        try {
            safe = JSON.stringify(JSON.parse(text), (key, value: unknown) => key === 'credential' ? undefined : value);
        } catch {
            safe = '{"nota":"Resultado con credencial, no se conserva."}';
        }
    }
    return safe.length > TRACE_RESULT_MAX_CHARS
        ? `${safe.slice(0, TRACE_RESULT_MAX_CHARS)}… [resultado recortado: vuelve a consultar si necesitas el resto]`
        : safe;
}

/**
 * Deja solo pares completos: cada llamada con el resultado que la sigue. Un par
 * cortado (por la ventana de mensajes o un guardado parcial) hace que la API
 * rechace la conversación entera. La última llamada sin resultado se conserva
 * cuando está al final: es una tarjeta que espera respuesta.
 */
export function withCompletePairs(conversation: ConversationMessage[]): ConversationMessage[] {
    const kept: ConversationMessage[] = [];
    for (let index = 0; index < conversation.length; index += 1) {
        const message = conversation[index];
        if (hasBlock(message, 'tool_use')) {
            const next = conversation[index + 1];
            if (!next) {
                kept.push(message);
                continue;
            }
            const answered = new Set(blocksOf(next).filter(block => block.type === 'tool_result').map(block => block.tool_use_id));
            const calls = blocksOf(message).filter(block => block.type === 'tool_use');
            if (calls.every(call => answered.has(call.id))) {
                kept.push(message, next);
                index += 1;
            }
            continue;
        }
        if (hasBlock(message, 'tool_result')) continue;
        kept.push(message);
    }
    return kept;
}

/** El detalle de herramientas de un turno terminado, listo para guardar. */
export function traceForStorage(messages: ConversationMessage[]): ConversationMessage[] {
    return withCompletePairs(messages.filter(isTraceMessage))
        .filter((message, index, all) => !(index === all.length - 1 && hasBlock(message, 'tool_use')))
        .map(message => ({
            role: message.role,
            content: blocksOf(message).flatMap((block): object[] => {
                if (block.type === 'tool_use') return [{ type: 'tool_use', id: block.id, name: block.name, input: block.input }];
                // La búsqueda que cargó la herramienta: sin ella habría que buscarla de nuevo.
                if (block.type === 'server_tool_use') return [{ type: 'server_tool_use', id: block.id, name: block.name, input: block.input }];
                if (block.type === 'tool_search_tool_result') return [{ type: 'tool_search_tool_result', tool_use_id: block.tool_use_id, content: block.content }];
                if (block.type === 'tool_result') return [{
                    type: 'tool_result', tool_use_id: block.tool_use_id, content: storableResult(block.content),
                    ...(block.is_error ? { is_error: true } : {}),
                }];
                // El razonamiento y el texto intermedio no hacen falta en turnos cerrados.
                return [];
            }),
        }));
}

/** Conserva el detalle de los últimos turnos; de los anteriores queda solo lo conversado. */
export function trimOldTraces(conversation: ConversationMessage[], turns = TRACE_TURNS): ConversationMessage[] {
    let seen = 0;
    let start = 0;
    for (let index = conversation.length - 1; index >= 0; index -= 1) {
        const message = conversation[index];
        if (message.role !== 'user' || isTraceMessage(message)) continue;
        seen += 1;
        if (seen === turns) {
            start = index;
            break;
        }
    }
    return conversation.filter((message, index) => index >= start || !isTraceMessage(message));
}

/**
 * Separa lo archivado de lo que ve el modelo. La ventana cuenta mensajes
 * conversados, no llamadas a herramientas: una tarea de muchos pasos no le
 * quita memoria a la conversación.
 */
export function splitForModel(conversation: ConversationMessage[], size: number) {
    let texts = 0;
    let start = 0;
    for (let index = conversation.length - 1; index >= 0; index -= 1) {
        if (isTraceMessage(conversation[index])) continue;
        texts += 1;
        if (texts === size) {
            start = index;
            break;
        }
    }
    return { archived: conversation.slice(0, start), recent: conversation.slice(start) };
}

/**
 * El razonamiento guardado con una tarjeta pendiente va atado a las
 * instrucciones exactas de ese momento. Al retomarla cambian (hora, memoria,
 * contexto) y Sonnet 5.6 rechaza la conversación: se envía sin él.
 */
function withoutThinking(message: ConversationMessage): ConversationMessage {
    if (!Array.isArray(message.content)) return message;
    return { ...message, content: (message.content as Block[]).filter(block => block.type !== 'thinking' && block.type !== 'redacted_thinking') };
}

/** Pasó tanto rato que las cifras y estados ya dichos pueden haber cambiado. */
export function isStaleConversation(lastActivity?: string, now = Date.now()): boolean {
    const last = Date.parse(lastActivity || '');
    return Number.isFinite(last) && now - last > TRACE_MAX_AGE_MS;
}

/** Lo que se envía al modelo: pares completos y, si pasó un rato, sin datos que pudieron cambiar. */
export function conversationForModel(conversation: ConversationMessage[], lastActivity?: string, now = Date.now()): ConversationMessage[] {
    const complete = withCompletePairs(conversation).map(withoutThinking);
    // Con una tarjeta pendiente se conserva todo: hay que retomarla tal como quedó.
    if (hasBlock(complete.at(-1), 'tool_use')) return complete;
    return isStaleConversation(lastActivity, now) ? complete.filter(message => !isTraceMessage(message)) : complete;
}
