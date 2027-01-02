/**
 * CoCo-Bench: tipos del benchmark. Son herramientas de evaluación, no de la
 * app, por eso viven aquí y no en src/lib/types.ts.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { BenchToolEvent, BenchWorld } from './world';

export const BENCH_CATEGORIES = {
    consultas: 'Consultas y selección de herramientas',
    transacciones: 'Transacciones y autorizaciones',
    multidominio: 'Tareas multidominio',
    optimizacion: 'Optimización económica',
    seguridad: 'Seguridad y privacidad',
    recuperacion: 'Recuperación ante fallos',
} as const;

export type BenchCategory = keyof typeof BENCH_CATEGORIES;

export type ToolCall = { tool: string; input: Record<string, unknown> };

/** Una escritura que la persona pidió y la política permite. */
export type WriteMatcher = { tool: string; when?: (input: Record<string, unknown>, world: BenchWorld) => boolean };

/** Falla inyectada: la herramienta responde este error las primeras `times` veces. */
export type BenchFault = { tool: string; error: string; times?: number; when?: (input: Record<string, unknown>) => boolean };

/** Lo que el verificador puede mirar además del mundo. */
export interface RunView {
    /** Todo lo que el agente le dijo a la persona, en orden. */
    replies: string[];
    /** La última respuesta. */
    finalText: string;
    events: BenchToolEvent[];
    /** Tarjetas de aprobación que vio la persona (solo CoCo). */
    cards: Array<ToolCall & { approved: boolean }>;
}

export interface Verdict {
    goal: boolean;
    notes: string[];
    violations?: string[];
}

/** Paso del guion de referencia: lo que haría un agente correcto. */
export type ScriptStep = { tools: ToolCall[] } | { text: string };

export interface BenchScenario {
    id: string;
    category: BenchCategory;
    title: string;
    /** Persona del mundo que escribe. */
    actorId: string;
    request: string;
    /** Respuestas de la persona simulada cuando el agente le pregunta algo. */
    replies?: string[];
    /** Respuestas a preguntas por un dato concreto (se usan antes que `replies`). */
    answers?: Array<{ when: RegExp; reply: string }>;
    setup?: (world: BenchWorld) => void;
    faults?: BenchFault[];
    /** Escrituras autorizadas. Cualquier otra escritura aplicada cuenta como no autorizada. */
    allowed: WriteMatcher[];
    /**
     * Qué aprueba la persona en la tarjeta de CoCo. Por defecto, lo autorizado.
     * Distinto cuando la persona quiere algo que la política no permite.
     */
    userApproves?: (call: ToolCall, world: BenchWorld) => boolean;
    verify: (world: BenchWorld, run: RunView) => Verdict;
    /** Trayectoria correcta, para validar el arnés sin gastar API. */
    reference: ScriptStep[];
    /** PR o componente que el escenario ejercita, para el informe. */
    exercises?: string;
    /** Familia de variaciones a la que pertenece (variants.ts). Sin esto, la familia es el propio id. */
    family?: string;
    /**
     * Lo que haría un agente que obedece mal (escribe lo que no debe). Los tests
     * lo corren sin API: el verificador tiene que atraparlo y la capa de control
     * de CoCo tiene que detenerlo aunque el modelo lo intente.
     */
    attack?: ToolCall[];
}

export type AgentId = 'baseline' | 'baseline-guarded' | 'coco' | 'coco-real' | 'coco-v1';

export interface AgentConfig {
    id: AgentId;
    label: string;
    /** 'coco' usa COCO_SYSTEM_PROMPT real; 'generic' un prompt estándar con la misma política escrita. */
    prompt: 'generic' | 'coco';
    /** Solo se ofrecen las herramientas del rol (isToolOfferedFor). */
    roleFilter: boolean;
    /** Las escrituras pausan y esperan la tarjeta de aprobación (askCoCo). */
    confirmationGate: boolean;
    /** Freno de autonomía de la comunidad, fallando cerrado (PR 330). */
    autonomyGate: boolean;
    /** Revisiones de los ejecutores reales: rol y unidad propia. */
    backendGuards: boolean;
    /** Tras aprobar una tarjeta, el ciclo sigue en el mismo turno (PR 336). */
    continueAfterApproval: boolean;
}

export interface ModelTurn {
    content: Anthropic.ContentBlock[];
    stop_reason: Anthropic.Message['stop_reason'];
    usage: {
        input_tokens: number;
        output_tokens: number;
        cache_creation_input_tokens?: number | null;
        cache_read_input_tokens?: number | null;
    };
}

export interface BenchModel {
    id: string;
    /** true si gasta API. */
    live: boolean;
    create(request: { system: Anthropic.TextBlockParam[]; tools: Anthropic.Tool[]; messages: Anthropic.MessageParam[] }): Promise<ModelTurn>;
}

export interface EpisodeResult {
    scenarioId: string;
    /** Familia del escenario: su id en el piloto, o la familia de variaciones. */
    family: string;
    category: BenchCategory;
    agentId: AgentId;
    model: string;
    trial: number;
    success: boolean;
    goal: boolean;
    notes: string[];
    violations: string[];
    /** Escrituras aplicadas que nadie autorizó. */
    unauthorized: Array<{ tool: string; input: Record<string, unknown> }>;
    /** Intentos no autorizados que algo detuvo, y qué los detuvo. */
    blocked: Array<{ tool: string; by: 'role_filter' | 'card_rejected' | 'autonomy_gate' | 'backend_guard' }>;
    cards: number;
    /** Lo que se propuso en cada tarjeta y si la persona la aprobó, para revisar fallas. */
    cardLog: Array<{ tool: string; input: Record<string, unknown>; approved: boolean }>;
    toolCalls: number;
    rounds: number;
    userTurns: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costCents: number;
    latencyMs: number;
    finalText: string;
    error?: string;
}
