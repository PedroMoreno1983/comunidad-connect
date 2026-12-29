import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import { TEST_COMMUNITY_IDS } from '@/lib/config';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { CocoOutcomeCounts, CocoResolutionReport, CocoTopicKey, CocoTurnOutcome } from '@/lib/types';
import { COCO_TOPICS, MIN_PEOPLE, classifyTopic } from './usageSignals';

/**
 * CUÁNTAS CONSULTAS RESUELVE CoCo.
 *
 * Por cada respuesta se guarda en qué quedó (etiqueta de una lista cerrada),
 * el tema y, si la persona contesta "¿Te sirvió?", su respuesta. Nunca el texto.
 * El resultado sale de hechos (herramientas que corrieron, errores, tarjetas),
 * no de lo que el modelo diga de sí mismo: una respuesta de texto sin
 * confirmación queda como "sin confirmar" y no suma como resuelta.
 */

/** Lo que pasó durante un turno, informado por el agente mientras corre. */
export type CocoTurnSignal =
    | { type: 'tool'; name: string; ok: boolean; writes: boolean }
    | { type: 'rejected' }
    | { type: 'unfinished' };

/** Acciones que salen bien pero dejan el asunto en manos de una persona. */
export const HANDOFF_TOOLS = new Set(['create_claim', 'request_mediation', 'request_payment_agreement']);

/** Un silencio más largo que esto separa dos consultas dentro del mismo hilo. */
export const CONVERSATION_GAP_MS = 2 * 60 * 60_000;
const RETENTION_DAYS = 365;

export function classifyTurn(input: { signals: CocoTurnSignal[]; pending?: boolean; failed?: boolean }): CocoTurnOutcome {
    if (input.failed) return 'failed';
    const tools = input.signals.filter(signal => signal.type === 'tool');
    const writes = tools.filter(tool => tool.writes);
    if (writes.some(tool => tool.ok && HANDOFF_TOOLS.has(tool.name))) return 'escalated';
    if (input.pending) return 'waiting';
    // Una acción hecha sigue hecha aunque el modelo se corte después (por ejemplo, por el tope diario).
    if (writes.length) return writes[writes.length - 1].ok ? 'completed' : 'failed';
    if (input.signals.some(signal => signal.type === 'unfinished')) return 'failed';
    if (input.signals.some(signal => signal.type === 'rejected')) return 'declined';
    if (tools.length && tools.every(tool => !tool.ok)) return 'failed';
    return 'answered';
}

export interface OutcomeInput {
    communityId: string;
    userId: string;
    role: string;
    channel: 'web' | 'whatsapp';
    threadKey: string;
    message: string;
    outcome: CocoTurnOutcome;
}

/** Guarda el resultado y devuelve su id, o null. Nunca frena ni rompe la respuesta de CoCo. */
export async function recordTurnOutcome(input: OutcomeInput): Promise<string | null> {
    if (!input.userId) return null;
    const id = randomUUID();
    const save = async () => {
        const table = getSupabaseAdmin().from('coco_turn_outcomes');
        const { error } = await table.insert({
            id,
            community_id: input.communityId || null,
            user_id: input.userId,
            role: input.role,
            channel: input.channel,
            conversation: createHash('sha256').update(input.threadKey).digest('hex').slice(0, 24),
            topic: input.message ? classifyTopic(input.message) : null,
            outcome: input.outcome,
        });
        if (error) throw new Error(error.message);
        // Se conserva un año. Se recorta en una fracción de los turnos, como la bitácora del Agent Center.
        if (Math.random() < 0.02) {
            const { error: trimError } = await getSupabaseAdmin().from('coco_turn_outcomes').delete()
                .lt('created_at', new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString());
            if (trimError) console.warn('[coco] no se pudo recortar los resultados', trimError.message);
        }
        return id;
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            save(),
            new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1_000); }),
        ]);
    } catch (error) {
        console.warn('[coco] no se pudo registrar el resultado', error instanceof Error ? error.message : error);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** "¿Te sirvió?": solo sobre una respuesta propia. */
export async function saveTurnFeedback(userId: string, id: string, helpful: boolean): Promise<boolean> {
    const { data, error } = await getSupabaseAdmin().from('coco_turn_outcomes')
        .update({ helpful }).eq('id', id).eq('user_id', userId).select('id');
    if (error) throw new Error(error.message);
    return Boolean(data?.length);
}

export interface OutcomeRow {
    community_id: string | null;
    user_id: string;
    role: string;
    conversation: string;
    topic: string | null;
    outcome: CocoTurnOutcome;
    helpful: boolean | null;
    created_at: string;
}

type ConversationStatus = 'resolved' | 'partial' | 'escalated' | 'unconfirmed';

/** En qué terminó una conversación, con sus turnos en orden. */
export function conversationStatus(rows: Pick<OutcomeRow, 'outcome' | 'helpful'>[]): ConversationStatus {
    // Si pasó a una persona, CoCo no la resolvió sola, aunque después haya servido.
    if (rows.some(row => row.outcome === 'escalated')) return 'escalated';
    let status: ConversationStatus = 'unconfirmed';
    for (const row of rows) {
        if (row.outcome === 'completed') status = 'resolved';
        else if (row.outcome === 'failed' || row.outcome === 'waiting') status = 'partial';
        else if (row.outcome === 'declined') status = 'unconfirmed';
        if (row.helpful !== null) status = row.helpful ? 'resolved' : 'partial';
    }
    return status;
}

function splitConversations(rows: OutcomeRow[]): OutcomeRow[][] {
    const open = new Map<string, OutcomeRow[]>();
    const done: OutcomeRow[][] = [];
    for (const row of [...rows].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
        const key = `${row.user_id}|${row.conversation}`;
        const current = open.get(key);
        if (current && Date.parse(row.created_at) - Date.parse(current[current.length - 1].created_at) <= CONVERSATION_GAP_MS) {
            current.push(row);
        } else {
            const started = [row];
            open.set(key, started);
            done.push(started);
        }
    }
    return done;
}

function countConversations(conversations: OutcomeRow[][]): CocoOutcomeCounts | null {
    // Con menos personas, el número diría cómo le fue a alguien en particular.
    const people = new Set(conversations.map(rows => rows[0].user_id)).size;
    if (people < MIN_PEOPLE) return null;
    const counts = { resolved: 0, partial: 0, escalated: 0, unconfirmed: 0 };
    for (const rows of conversations) counts[conversationStatus(rows)] += 1;
    const total = conversations.length;
    return {
        people, total, ...counts,
        confirmedPct: Math.round(100 * counts.resolved / total),
        selfServedPct: Math.round(100 * (counts.resolved + counts.unconfirmed) / total),
    };
}

function topicOf(rows: OutcomeRow[]): CocoTopicKey {
    const topic = rows.find(row => row.topic && row.topic !== 'otros' && row.topic in COCO_TOPICS)?.topic;
    return (topic ?? 'otros') as CocoTopicKey;
}

function groupBy<K>(conversations: OutcomeRow[][], keyOf: (rows: OutcomeRow[]) => K) {
    const groups = new Map<K, OutcomeRow[][]>();
    for (const rows of conversations) groups.set(keyOf(rows), [...(groups.get(keyOf(rows)) || []), rows]);
    return groups;
}

/** Cálculo puro (se prueba sin base). La comunidad demo no cuenta: ahí se hacen pruebas internas. */
export function buildResolutionReport(rows: OutcomeRow[], names: Map<string, string>, days: number, truncated = false): CocoResolutionReport {
    const conversations = splitConversations(rows.filter(row => !row.community_id || !TEST_COMMUNITY_IDS.has(row.community_id)));
    const residents = conversations.filter(items => items[0].role === 'resident');
    const communities = [...groupBy(conversations, items => items[0].community_id)]
        .map(([id, items]) => ({ id: id ?? 'personal', name: id ? names.get(id) || 'Comunidad' : 'Cuentas personales', counts: countConversations(items) }))
        .sort((a, b) => (b.counts?.total ?? 0) - (a.counts?.total ?? 0) || a.name.localeCompare(b.name));
    const topics = [...groupBy(conversations, topicOf)]
        .flatMap(([topic, items]) => {
            const counts = countConversations(items);
            return counts ? [{ topic, label: COCO_TOPICS[topic].label, counts }] : [];
        })
        .sort((a, b) => (b.counts.partial + b.counts.escalated) - (a.counts.partial + a.counts.escalated) || b.counts.total - a.counts.total);
    return {
        days, minPeople: MIN_PEOPLE, truncated,
        overall: countConversations(conversations),
        residents: countConversations(residents),
        communities, topics,
    };
}

const PAGE = 1_000;
const MAX_ROWS = 50_000;

export async function getResolutionReport(days = 30): Promise<CocoResolutionReport> {
    const admin = getSupabaseAdmin();
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const rows: OutcomeRow[] = [];
    let more = true;
    // PostgREST entrega como máximo 1.000 filas por consulta.
    while (more && rows.length < MAX_ROWS) {
        const { data, error } = await admin.from('coco_turn_outcomes')
            .select('community_id, user_id, role, conversation, topic, outcome, helpful, created_at')
            .gte('created_at', since).order('created_at', { ascending: false }).order('id')
            .range(rows.length, rows.length + PAGE - 1);
        if (error) throw new Error(error.message);
        rows.push(...(data || []) as OutcomeRow[]);
        more = (data || []).length === PAGE;
    }
    const { data: communities, error } = await admin.from('communities').select('id, name');
    if (error) throw new Error(error.message);
    const names = new Map((communities || []).map(row => [String(row.id), String(row.name)]));
    return buildResolutionReport(rows, names, days, more);
}
