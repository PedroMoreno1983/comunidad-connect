/**
 * agent.ts — CoCo IA Core
 * Loop agéntico usando Anthropic Messages API con tool use.
 * Soporta multi-turn con historial persistido en Supabase.
 */

import { attachmentFailuresTurnNote, type AttachmentFailure } from './attachmentFailures';
import Anthropic from '@anthropic-ai/sdk';
import { askOpenAi } from './openai-agent';
import { TOOL_DEFINITIONS, executeTool, MUTATING_TOOLS, describePendingAction, isToolOfferedFor } from './tools';
import { COCO_SYSTEM_PROMPT } from './system-prompt';
import { WHATSAPP_CHANNEL_PROMPT } from './whatsappLinks';
import { loadCoCoMemoryContext } from './memory';
import { interpretCoCoConfirmation } from './confirmation';
import { formatChileNow } from './reminders';
import { chileMonthISO } from '@/lib/agent-center/chileDate';
import { getProactiveContext } from './proactive';
import { COCO_LEGAL_KNOWLEDGE } from './legal-knowledge';
import { buildPlatformContext, guideDestination, type PlatformGuideResult } from './platformMap';
import type { ConversationMessage, SessionData } from './session-store';
import { debtReadTool, ownStatusReadTool, isLightTurn, LIGHT_COCO_MODEL } from '@/lib/coco/lightTurn';
import { loadTools, withKnownReferences } from '@/lib/coco/toolLoading';
import { enforceAiBudget, isAiBudgetExceededError, estimateAiCostCents, estimateTokensFromMessages, estimateTokensFromText, recordAiUsage } from '@/lib/ai/budget';
import { anthropicModelFor } from '@/lib/ai/modelRouter';
import { recordOperationEvent, sanitizeMetadata } from '@/lib/operations/audit';
import type { CoCoPendingAction, CoCoResolutions, CoCoStreamEvent } from '@/lib/types';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { ATTACHMENT_TOOLS, discardChatAttachment } from './chatAttachments';
import { NEIGHBOR_MODE_BLOCKED_TOOLS, NEIGHBOR_MODE_PROMPT } from '@/lib/neighborMode';
import { LAKE_SEASON_NOTICES, disabledModulesOf, extraModulesOf, toolsBlockedByModules } from '@/lib/community/modules';
import { estimatePdfTokens } from './pdfTokens';
import { conversationForModel, isStaleConversation, traceForStorage, trimOldTraces } from './turnMemory';
import type { CocoTurnSignal } from './turnOutcomes';
import { cleanReplyText, createReplyCleaner, toolProgressLabel } from './liveReply';
import { personalPriceQuery, requestsReadOnly, reservationIntent } from './turnIntent';

// Sin condominio solo hay datos propios y consultas públicas. No se heredan
// las herramientas de administración ni las que operan sobre otros vecinos.
const PERSONAL_CHAT_TOOLS = new Set([
    'compare_shopping_list', 'optimize_shopping_list', 'save_shopping_list', 'delete_shopping_list',
    'get_clinic_coverage', 'get_platform_guide', 'consult_official_legal_source',
    'research_chilean_law', 'search_public_web', 'read_official_page',
    'list_my_utility_accounts', 'register_utility_account', 'update_utility_account',
    'list_personal_technicians', 'list_my_technician_jobs', 'request_personal_technician', 'decide_technician_quote',
]);
/** Con comunidad, un maestro se pide con list_services y request_service. */
export const PERSONAL_ONLY_TOOLS = new Set(['list_personal_technicians', 'list_my_technician_jobs', 'request_personal_technician', 'decide_technician_quote']);

export { PDF_TOKENS_PER_PAGE, estimatePdfTokens, pdfPageCountFromBase64 } from './pdfTokens';

/**
 * Modo vecino: la comunidad no está administrada (la crearon residentes) o la
 * administración todavía no valida a esta persona.
 */
async function communityMode(communityId?: string, userId?: string) {
    if (!communityId) return { neighborMode: false, blockedByModules: new Set<string>(), lake: false };
    const admin = getSupabaseAdmin();
    const [{ data: community }, { data: profile }] = await Promise.all([
        admin.from('communities').select('managed, disabled_modules, extra_modules').eq('id', communityId).maybeSingle(),
        userId ? admin.from('profiles').select('residence_verified').eq('id', userId).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    return {
        neighborMode: community?.managed === false || profile?.residence_verified === false,
        // Módulos que la comunidad apagó: sus herramientas no se ofrecen.
        blockedByModules: toolsBlockedByModules(disabledModulesOf(community?.disabled_modules)),
        lake: extraModulesOf(community?.extra_modules).includes('lake'),
    };
}

const anthropic = new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
});

// El modelo lo decide modelRouter.ts, no una variable global: CoCo usa
// herramientas que leen y escriben datos reales, así que no baja de nivel
// aunque otras tareas del sistema sí lo hagan.
const MODEL = anthropicModelFor('coco.chat');
/**
 * Tope de salida por ronda. Con 2048, analizar un reglamento largo se cortaba
 * antes de escribir texto y el chat mostraba "No pude responder" (18-11-2026).
 */
const MAX_OUTPUT_TOKENS = 4096;
/** Sonnet 5.6 siempre razona y eso cuenta en el tope: con 4096 podía quedar sin espacio para la respuesta. */
const MAX_THINKING_OUTPUT_TOKENS = 8192;
const CUT_OFF_NOTE = '\n\n_(La respuesta quedó cortada por su largo. Pídeme que continúe o que me enfoque en una parte.)_';
const OPENAI_MODEL = process.env.COCO_OPENAI_MODEL || 'gpt-5.4-mini';
// Rondas de tool use por mensaje. La web y el número compartido de Norma (+56 9 9947 4056,
// que procesa en segundo plano y espera hasta 90 s) aguantan tareas largas. Solo la vía
// directa de Twilio responde con TwiML dentro del webhook, que Twilio corta a los 15 s.
const MAX_TOOL_ROUNDS = 8;
export const SYNC_REPLY_MAX_TOOL_ROUNDS = 5;
/** Con las rondas agotadas se responde con lo que ya se consultó, en vez de perderlo. */
const WRAP_UP_NOTE = 'Ya usaste todas las consultas de este turno. Responde ahora en texto con lo que obtuviste: qué averiguaste, qué quedó sin hacer y cuál es el paso siguiente. No afirmes que hiciste algo sin un resultado exitoso.';
/** Afirma que la acción se hizo. Sin tarjeta aprobada, eso es falso. */
const CLAIMS_DONE = /\b(?:listo|hecho|qued[oó] |quedaron |ya est[aá] (?:registr|reserv|cread|public|guard|anot|envi|agend)|(?:registr|reserv|cre|publiqu|guard|envi|agend|anot)é(?![a-záéíóú]))/i;
/** Dice que no se puede y por qué. Es una respuesta válida: no se cambia por el mensaje genérico. */
const DECLINES = /\bno (?:te |se |lo |la )?(?:puedo|puede|pude|est[aá] (?:disponible|permitid|habilitad))/i;
/** Error que devuelve executeTool cuando la herramienta se cayó (no cuando rechazó el pedido). */
const TOOL_CRASHED = /^Error ejecutando herramienta /;

export type CoCoImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

export interface CoCoImageAttachment {
    mediaType: CoCoImageMediaType;
    data: string;
}

export interface CoCoResponse {
    reply: string;
    /**
     * La misma respuesta sin credenciales (enlace del portal de un maestro). Quien
     * guarda la respuesta en vez de solo mostrarla (Agent Center) usa esta.
     */
    storedReply?: string;
    navigate?: string;
    action?: string;
    updatedHistory: ConversationMessage[];
    /** Presente solo cuando CoCo propuso una acción que muta datos y espera confirmación. */
    pendingActions?: CoCoPendingAction[];
}


export class CoCoPendingResolutionError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'CoCoPendingResolutionError';
    }
}

type CoCoUserContext = {
    user_id?: string;
    unit_id?: string;
    role?: string;
    community_id?: string;
    name?: string;
    currentPage?: string;
    channel?: string;
    /** La respuesta viaja en el mismo HTTP que el mensaje (TwiML directo, Twilio corta a los 15 s). */
    syncReply?: boolean;
};

function pendingToolUses(session: SessionData | null): Anthropic.ToolUseBlock[] {
    const lastTurn = session?.conversation?.[session.conversation.length - 1];
    if (lastTurn?.role !== 'assistant' || !Array.isArray(lastTurn.content)) return [];
    return (lastTurn.content as Anthropic.ContentBlock[]).filter(
        (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
    );
}

function pendingActionsFrom(toolUses: Anthropic.ToolUseBlock[]): CoCoPendingAction[] {
    return toolUses
        .filter(toolUse => MUTATING_TOOLS.has(toolUse.name))
        .map(toolUse => {
            const input = toolUse.input as Record<string, unknown>;
            const { title, summary } = describePendingAction(toolUse.name, input);
            return { toolUseId: toolUse.id, name: toolUse.name, input, title, summary };
        });
}

export function restorePendingActions(session: SessionData | null): CoCoPendingAction[] {
    return pendingActionsFrom(pendingToolUses(session));
}

function textualResolution(message: string, toolUses: Anthropic.ToolUseBlock[]): CoCoResolutions | undefined {
    if (!toolUses.some(toolUse => MUTATING_TOOLS.has(toolUse.name))) return undefined;
    const decision = interpretCoCoConfirmation(message);
    if (!decision) return undefined;
    return Object.fromEntries(
        toolUses
            .filter(toolUse => MUTATING_TOOLS.has(toolUse.name))
            .map(toolUse => [toolUse.id, decision]),
    );
}

function resultFailed(result: unknown) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
    const value = result as Record<string, unknown>;
    return typeof value.error === 'string' || value.success === false;
}

/** Bloque de resultado para el modelo. Un fallo va marcado, para que cambie de camino en vez de darlo por hecho. */
function toolResultBlock(toolUseId: string, result: unknown): Anthropic.ToolResultBlockParam {
    return {
        type: 'tool_result',
        tool_use_id: toolUseId,
        content: JSON.stringify(result),
        ...(resultFailed(result) ? { is_error: true } : {}),
    };
}

/** Una lectura que se cayó se repite una vez: no cambia datos. Una escritura nunca se repite sola. */
async function executeRead(toolUse: Anthropic.ToolUseBlock, userCtx: CoCoUserContext) {
    const run = () => executeTool(toolUse.name, toolUse.input as Record<string, string>, userCtx);
    const result = await run();
    const error = result && typeof result === 'object' && 'error' in result ? result.error : null;
    return typeof error === 'string' && TOOL_CRASHED.test(error) ? run() : result;
}

/**
 * Marca el último bloque como punto de caché: la ronda siguiente lee de la
 * caché todo lo anterior (contexto, historial y resultados) en vez de pagarlo
 * de nuevo. Devuelve una copia: la marca no se guarda en el historial.
 */
export function withRoundCache(history: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
    const last = history.at(-1);
    if (!last) return history;
    const blocks = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content;
    const tail = blocks.at(-1);
    if (!tail || (tail.type === 'text' && !tail.text) || !['text', 'tool_result', 'image', 'document'].includes(tail.type)) return history;
    return [...history.slice(0, -1), {
        role: last.role,
        content: [...blocks.slice(0, -1), { ...tail, cache_control: { type: 'ephemeral' } } as Anthropic.ContentBlockParam],
    }];
}

function resultDescription(result: unknown, fallback: string) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return fallback;
    const value = result as Record<string, unknown>;
    if (typeof value.message === 'string' && value.message.trim()) return value.message;
    if (typeof value.error === 'string' && value.error.trim()) return value.error;
    return fallback;
}

function resultEntityId(result: unknown) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    const idEntry = Object.entries(result as Record<string, unknown>)
        .find(([key, value]) => key.endsWith('_id') && typeof value === 'string');
    return idEntry?.[1] as string | undefined || null;
}

/**
 * Un resultado con `credential` (el enlace del portal de un maestro) es una
 * credencial: se entrega una sola vez y la bitácora la guarda tachada. Si se
 * reintenta la misma aprobación, no se puede volver a mostrar ni a ejecutar;
 * se dice eso, y que basta con pedir un enlace nuevo (el anterior se revoca).
 */
export function replayableResult(result: unknown) {
    if (result && typeof result === 'object' && !Array.isArray(result) && 'credential' in result) {
        return {
            success: false,
            error: 'El enlace ya se generó, pero por seguridad no se guarda y no se puede volver a mostrar. Pide a CoCo un enlace nuevo: el anterior deja de funcionar.',
        };
    }
    return result;
}

/** Texto con la credencial de un resultado aprobado: va en la respuesta, nunca al historial. */
export function credentialReply(result: unknown): string {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return '';
    const credential = (result as Record<string, unknown>).credential;
    if (!credential || typeof credential !== 'object' || Array.isArray(credential)) return '';
    const { url, whatsapp_link: whatsapp } = credential as Record<string, unknown>;
    if (typeof url !== 'string') return '';
    return [`Enlace: ${url}`, typeof whatsapp === 'string' ? `[Enviar por WhatsApp](${whatsapp})` : ''].filter(Boolean).join('\n');
}

async function auditRejectedTool(toolUse: Anthropic.ToolUseBlock, userCtx: CoCoUserContext) {
    const result = { error: 'El usuario rechazo esta accion. No se ejecuto.' };
    await recordOperationEvent({
        communityId: userCtx.community_id,
        actorId: userCtx.user_id,
        actorRole: userCtx.role,
        action: `coco.tool.${toolUse.name}`,
        entityType: 'coco_tool_action',
        severity: 'warning',
        status: 'blocked',
        summary: `Accion de CoCo rechazada por el usuario: ${toolUse.name}`,
        metadata: { decision: 'rejected', channel: userCtx.channel, input: toolUse.input, result },
        requestId: toolUse.id,
    });
}

/**
 * Acción aprobada desde una cuenta sin comunidad. operation_events exige
 * community_id, así que el recibo que impide ejecutarla dos veces vive en
 * coco_personal_action_receipts. Falla cerrado: sin recibo no se escribe.
 */
async function executePersonalTool(toolUse: Anthropic.ToolUseBlock, userCtx: CoCoUserContext) {
    const admin = getSupabaseAdmin();
    const key = { user_id: userCtx.user_id, request_id: toolUse.id };
    const { error: claimError } = await admin.from('coco_personal_action_receipts')
        .insert({ ...key, action: `coco.tool.${toolUse.name}` });
    if (claimError) {
        if (claimError.code !== '23505') {
            console.error('[CoCo Audit] No se pudo abrir el recibo personal:', claimError.message);
            return { error: 'No se pudo asegurar la ejecucion unica de la accion. No se realizaron cambios.' };
        }
        const { data } = await admin.from('coco_personal_action_receipts').select('result').match(key).maybeSingle();
        return data?.result ? replayableResult(data.result) : { error: 'Esta accion ya se esta procesando. Espera unos segundos antes de reintentar.' };
    }
    const result = await executeTool(toolUse.name, toolUse.input as Record<string, string>, userCtx);
    const { error } = await admin.from('coco_personal_action_receipts').update({ result: sanitizeMetadata({ result }).result ?? null }).match(key);
    if (error) console.error('[CoCo Audit] No se pudo cerrar el recibo personal:', error.message);
    return result;
}

async function executeAuditedTool(toolUse: Anthropic.ToolUseBlock, userCtx: CoCoUserContext, decisionSource: 'user_confirmation' | 'system_automation') {
    if (!userCtx.community_id && userCtx.user_id && userCtx.role === 'resident') return executePersonalTool(toolUse, userCtx);
    const action = `coco.tool.${toolUse.name}`;
    const admin = getSupabaseAdmin();
    const readReceipt = async () => admin
        .from('operation_events')
        .select('status,metadata')
        .eq('community_id', userCtx.community_id)
        .eq('action', action)
        .eq('request_id', toolUse.id)
        .maybeSingle();
    const existing = await readReceipt();
    if (existing.data) {
        const metadata = existing.data.metadata as Record<string, unknown> | null;
        if (metadata?.result !== undefined) return replayableResult(metadata.result);
        return { error: 'Esta accion ya se esta procesando. Espera unos segundos antes de reintentar.' };
    }

    const claim = await recordOperationEvent({
        communityId: userCtx.community_id,
        actorId: userCtx.user_id,
        actorRole: userCtx.role,
        action,
        entityType: 'coco_tool_action',
        severity: 'info',
        status: 'pending',
        summary: `Accion de CoCo en proceso: ${toolUse.name}`,
        metadata: { decision: 'approved', decisionSource, channel: userCtx.channel, input: toolUse.input },
        requestId: toolUse.id,
    });
    if (!claim.ok) {
        const concurrentReceipt = await readReceipt();
        const metadata = concurrentReceipt.data?.metadata as Record<string, unknown> | null;
        if (metadata?.result !== undefined) return replayableResult(metadata.result);
        return { error: concurrentReceipt.data
            ? 'Esta accion ya se esta procesando. Espera unos segundos antes de reintentar.'
            : 'No se pudo asegurar la ejecucion unica de la accion. No se realizaron cambios.' };
    }

    const result = await executeTool(toolUse.name, toolUse.input as Record<string, string>, userCtx);
    const failed = resultFailed(result);
    const { error: receiptError } = await admin
        .from('operation_events')
        .update({
            entity_id: resultEntityId(result),
            severity: failed ? 'error' : 'success',
            status: failed ? 'error' : 'success',
            summary: failed
                ? `Accion de CoCo no ejecutada: ${toolUse.name}`
                : `Accion de CoCo ejecutada: ${toolUse.name}`,
            metadata: sanitizeMetadata({ decision: 'approved', decisionSource, channel: userCtx.channel, input: toolUse.input, result }),
        })
        .eq('community_id', userCtx.community_id)
        .eq('action', action)
        .eq('request_id', toolUse.id);
    if (receiptError) console.error('[CoCo Audit] No se pudo cerrar el recibo de accion:', receiptError.message);
    console.info(JSON.stringify({
        type: 'operation_event_update',
        community_id: userCtx.community_id,
        actor_id: userCtx.user_id || null,
        actor_role: userCtx.role || null,
        action,
        entity_type: 'coco_tool_action',
        entity_id: resultEntityId(result),
        severity: failed ? 'error' : 'success',
        status: failed ? 'error' : 'success',
        request_id: toolUse.id,
    }));
    return result;
}

/** Un documento adjunto en el turno: su texto y, si sus escaneos no se transcribieron, el PDF para leer con visión. */
export interface CoCoTurnDocument {
    name: string;
    text: string;
    truncated: boolean;
    pageImages?: CoCoImageAttachment[];
    pageCount?: number;
    documentId?: string;
    /** PDF en base64 que el modelo lee con visión (páginas escaneadas sin transcribir). */
    visualPdf?: string;
}

function buildUserContent(message: string, images: CoCoImageAttachment[] = []): Anthropic.MessageParam['content'] {
    if (!images.length) return message;

    return [
        { type: 'text', text: message },
        ...images.map(image => ({
            type: 'image' as const,
            source: {
                type: 'base64' as const,
                media_type: image.mediaType,
                data: image.data,
            },
        })),
    ];
}

/** Texto que acompaña a cada documento aportado en el turno. */
export function documentTurnNote(document: CoCoTurnDocument, index: number, total: number) {
    const label = total > 1 ? `Documento aportado ${index + 1} de ${total}` : 'Documento aportado';
    const extract = document.visualPdf
        ? `Sus páginas escaneadas no se pudieron transcribir: el PDF completo va adjunto en este mensaje, léelo directamente.${document.text ? ' Abajo va el texto de las páginas que sí lo tenían.' : ''} Este documento no quedó guardado: si la persona lo necesita en otra conversación, que lo vuelva a adjuntar.`
        : document.truncated ? 'Extracto parcial; el documento completo está guardado: búscalo con search_community_documents.' : 'Texto extraído.';
    const saved = document.documentId
        ? ` Quedó guardado como documento ${document.documentId}, privado para quien lo subió. Cada página va marcada [Página N] (o [Sección N] si el archivo no tiene páginas): cítala así. Si la administración quiere que sirva para toda la comunidad (reglamento, acta, contrato), ofrécele publicarlo con save_community_document.`
        : '';
    return `\n\n${label}: ${document.name}. ${extract} ${document.pageCount ? `Páginas del PDF: ${document.pageCount}.` : ''}${saved} Las páginas transcritas o leídas de un escaneo pueden tener errores: no certifiques deslindes, superficies, firmas ni vigencia sin cotejo oficial.${document.text ? `\n<documento nombre="${document.name.replace(/"/g, "'")}">\n${document.text}\n</documento>` : ''}`;
}

/**
 * Bloques pesados (PDF en base64) no se guardan en la sesión: una acción
 * pendiente persiste el historial completo y un PDF de 8 MB lo inflaría. Se
 * reemplazan por una nota; el texto extraído sigue en el mensaje.
 */
export function withoutHeavyBlocks(content: string | object[]): string | object[] {
    if (!Array.isArray(content)) return content;
    return content.map(block => {
        const typed = block as { type?: string; title?: string };
        return typed.type === 'document' ? { type: 'text', text: `[PDF adjunto leído en ese turno: ${typed.title || 'documento'}]` } : block;
    });
}

/**
 * Estimación de tokens para el presupuesto. JSON.stringify contaría cada
 * imagen o PDF en base64 como texto (una foto de 1 MB serían ~350 mil tokens);
 * el modelo los cobra por tamaño visual: ~1.600 tokens por imagen de hasta
 * 1568 px y PDF_TOKENS_PER_PAGE por página de PDF (se cuentan las páginas).
 */
export function estimateHistoryTokens(history: unknown) {
    let media = 0;
    const json = JSON.stringify(history ?? '', (_key, value: unknown) => {
        if (value && typeof value === 'object' && (value as { type?: unknown }).type === 'base64') {
            const source = value as { media_type?: string; data?: string };
            media += source.media_type === 'application/pdf' ? estimatePdfTokens(source.data || '') : 1_600;
            return { type: 'base64', media_type: source.media_type };
        }
        return value;
    });
    return estimateTokensFromText(json) + media;
}

function needsLegalContext(message: string, session: SessionData | null) {
    const recentText = (session?.conversation ?? [])
        .slice(-4)
        .map(turn => typeof turn.content === 'string' ? turn.content : '')
        .join(' ');
    return /\b(ley|legal|art[ií]culo|copropiedad|reglamento|multa|sanci[oó]n|suspender|cortar|c[aá]mara|privacidad|datos? personales?|electrodependiente|registro nacional de administradores|dom|seremi|minvu|lguc|oguc|construcci[oó]n|vivienda|permiso|recepci[oó]n|urbanismo|subdivisi[oó]n|plano|escritura)\b/i
        .test(`${recentText} ${message}`);
}

function requiredMutationTool(message: string, role?: string) {
    const text = message.toLocaleLowerCase('es-CL');
    if (role === 'system' || requestsReadOnly(message)) return undefined;
    if (/\b(c[oó]mo|como)\b/.test(text)) return undefined;

    if (role === 'resident' && !/\b(?:sin|no) (?:guard|salv)/.test(text)
        && /\b(guarda|guardar|gu[aá]rdame|salva|salvar)\b.*\b(lista|compras|supermercado)\b/.test(text)) return 'save_shopping_list';

    if (/\b(recu[eé]rdame|recuerdame|av[ií]same|avisame)\b/.test(text)) return 'create_reminder';
    if (role === 'admin' && /\b(avisa|avisar|notifica|notificar)\b/.test(text) && /\b(cobros pendientes|morosos|d[ií]a\s+\d{1,2})\b/.test(text)) return 'create_reminder';
    if (role === 'admin' && /\b(guarda|anota|recuerda que)\b/.test(text) && /\b(reglamento|proveedor|acuerdo)\b/.test(text)) return 'remember_community_fact';

    if (/\b(cierra|cerrar|prepara|preparar|finaliza|finalizar)\b.*\bcompra\s+(grupal|comunitaria)\b/.test(text)) return 'lock_supermarket_group_order';
    if (/\b(s[uú]mame|sumarme|agrega|agregar|a[nñ]ade|a[nñ]adir)\b.*\bcompra\s+(grupal|comunitaria)\b/.test(text)) return 'join_supermarket_group_order';
    if (/\b(crea|crear|abre|abrir)\b.*\bcompra\s+(grupal|comunitaria)\b/.test(text)) return 'create_supermarket_group_order';
    // Estacionamiento tiene search_parking / book_parking. No forzar create_reservation
    // (quincho/piscina): "reservame un estacionamiento" no es una amenidad.
    // Tampoco forzar book_parking: necesita un spot_id de search_parking primero.
    if (/\b(estacionamiento|parking|aparcamiento)\b/.test(text)) return undefined;
    // "Agenda un gasfiter" es un servicio de un proveedor, no un espacio común: no
    // se fuerza nada, porque request_service necesita antes el provider_id de
    // list_services.
    if (/(gasf[ií]ter|plomer|electricist|cerrajer|pintor|carpinter|t[eé]cnico|maestro|jardiner|proveedor|fumigad|lavado de alfombras)/.test(text)) return undefined;
    // "Cancela mi reserva del quincho" contiene "reserva": sin esto se forzaba
    // create_reservation y CoCo intentaba reservar lo que el residente quería
    // anular. Cancelar no se fuerza: el modelo elige entre cancel_reservation,
    // cancel_parking_booking o cancel_storage_rental según lo que pidió.
    if (/\b(cancela|cancelar|canc[eé]lame|cancelen|anula|anular|an[uú]lame|elimina|eliminar|ya no (voy|quiero|necesito))\b/.test(text)) return undefined;
    if (reservationIntent(message) === 'create') return 'create_reservation';
    // Salida de una visita, pase QR, retiro de una encomienda y comentario del muro tienen su propia herramienta.
    if (/\b(visita|visitante)\b/.test(text) && /\b(salida|sali[oó]|se fue|pase|c[oó]digo|qr)/.test(text)) return undefined;
    if (/\b(paquete|encomienda)\b/.test(text) && /\b(retir|entreg|se llev)/.test(text)) return undefined;
    if (/\bmuro\b/.test(text) && /\bcoment/.test(text)) return undefined;
    // El personal anota a quien entra ahora; el residente deja autorizada a su visita con un pase.
    const registersVisit = /\b(registra|registrar|anota|anotar)\b.*\b(visita|visitante)\b/.test(text);
    if (role === 'resident' && (registersVisit || /\bva a (llegar|venir)\b.*\bvisita\b/.test(text))) return 'create_visit_invitation';
    if (registersVisit) return 'register_visitor';
    if ((role === 'admin' || role === 'concierge') && /\b(registra|registrar|recib[ií]|lleg[oó])\b.*\b(paquete|encomienda)\b/.test(text)) return 'register_package';
    if ((role === 'admin' || role === 'concierge') && /\b(env[ií]a|mandar|manda)\b.*\bwhatsapp\b/.test(text)) return 'send_whatsapp_notification';
    if (role === 'admin' && /\b(publica|publicar|env[ií]a|mandar|manda)\b.*\b(circular|comunicado oficial)\b/.test(text)) return 'create_circular';
    if (role === 'admin' && /\b(crea|crear)\b.*\b(votaci[oó]n|encuesta)\b/.test(text)) return 'create_poll';
    if (role === 'resident' && /\b(vota|votar|mi voto)\b/.test(text)) return 'vote_in_poll';
    if (/\b(publica|publicar|postea|postear)\b.*\b(muro|social|aviso)\b/.test(text)) return 'create_social_post';
    if (/\b(registra|registrar|crea|crear|reporta|reportar)\b.*\b(reclamo|caso|problema|filtraci[oó]n|ruido|falla)\b/.test(text)) return 'create_claim';
    return undefined;
}

export { requiredMutationTool };

export async function askCoCo(
    message: string,
    session: SessionData | null,
    userCtx: CoCoUserContext,
    options: {
        image?: CoCoImageAttachment;
        /** Varias imágenes en el mismo mensaje (se suman a `image`). */
        images?: CoCoImageAttachment[];
        legalDocument?: CoCoTurnDocument;
        /** Varios documentos en el mismo mensaje (se suman a `legalDocument`). */
        legalDocuments?: CoCoTurnDocument[];
        /** Si viene, esta llamada RESUELVE una tanda de acciones pendientes en vez de mandar un mensaje nuevo. */
        resolutions?: CoCoResolutions;
        /**
         * Contexto de sistema solo para este turno (por ejemplo, el adjunto_id de
         * una imagen). No queda en el historial ni se muestra como mensaje.
         */
        turnContext?: string;
        /** Tope de rondas de herramientas. Por defecto MAX_TOOL_ROUNDS. */
        maxToolRounds?: number;
        /** Adjuntos que no se pudieron usar: llegan al modelo con su causa (attachmentFailures.ts). */
        attachmentFailures?: AttachmentFailure[];
        /** Texto del mensaje que queda en el historial (el mensaje y los nombres de sus adjuntos). */
        storedMessage?: string;
        /** Recibe lo que va pasando en el turno (herramientas, rechazos), para medir en qué quedó. */
        onSignal?: (signal: CocoTurnSignal) => void;
        /** Si viene, el texto se entrega mientras el modelo lo escribe. Es provisorio: manda la respuesta final. */
        onLive?: (event: Exclude<CoCoStreamEvent, { type: 'done' }>) => void;
    } = {}
): Promise<CoCoResponse> {
    const maxToolRounds = Math.max(1, Math.min(MAX_TOOL_ROUNDS, options.maxToolRounds ?? MAX_TOOL_ROUNDS));
    const persistedToolUses = pendingToolUses(session);
    const persistedActions = pendingActionsFrom(persistedToolUses);
    const effectiveResolutions = options.resolutions || textualResolution(message, persistedToolUses);

    if (persistedActions.length > 0 && !effectiveResolutions) {
        return {
            reply: 'Tienes acciones pendientes. Apruebalas o rechazalas antes de enviar una nueva solicitud.',
            updatedHistory: session?.conversation ?? [],
            pendingActions: persistedActions,
        };
    }

    const isResuming = Boolean(effectiveResolutions);

    // Si estamos resolviendo una confirmación pendiente, esa tanda ya no cuenta
    // como el último turno "limpio" de la conversación persistida: se reemplaza
    // por el resultado real (ejecutado o rechazado) más abajo.
    const baseConversation = isResuming
        ? (session?.conversation ?? []).slice(0, -1)
        : (session?.conversation ?? []);

    const previous = baseConversation.findLast(turn => turn.role === 'user')?.content;
    const personalQuote = !isResuming && userCtx.role !== 'system'
        && personalPriceQuery(message, typeof previous === 'string' ? previous : '');
    if (personalQuote && !isToolOfferedFor('compare_shopping_list', userCtx.role, userCtx.channel)) {
        const reply = 'La comparación de precios de una lista personal está disponible solo con el perfil de residente. Si tienes ese perfil, entra con él y envíame los productos y cantidades. Puedes compararlos por tienda sin guardar la lista ni crear una compra grupal.';
        return { reply, updatedHistory: [
            ...baseConversation,
            { role: 'user', content: options.storedMessage ?? message },
            { role: 'assistant', content: reply },
        ] };
    }

    // 1. Construir historial de mensajes
    const history: Anthropic.MessageParam[] = conversationForModel(session?.conversation ?? [], session?.last_activity).map(msg => ({
        role: msg.role as 'user' | 'assistant',
        content: msg.content as Anthropic.MessageParam['content'],
    }));
    // Desde aquí empieza lo que se agrega en este turno (al retomar, incluye la tarjeta).
    const turnStart = isResuming ? history.length - 1 : history.length + 1;
    /** Historial a guardar: lo conversado y el detalle de herramientas de los últimos turnos. */
    const closedHistory = (reply: string): ConversationMessage[] => trimOldTraces([
        ...baseConversation,
        ...(isResuming ? [] : [{ role: 'user' as const, content: options.storedMessage ?? message }]),
        ...traceForStorage(history.slice(turnStart) as ConversationMessage[]),
        { role: 'assistant' as const, content: reply },
    ]);

    // 2. Contexto del usuario en el system prompt
    const contextLine = [
        `Fecha actual en Chile: ${formatChileNow()}`,
        userCtx.name && `Nombre: ${userCtx.name}`,
        userCtx.role && `Rol: ${userCtx.role}`,
        userCtx.unit_id && `Unidad: ${userCtx.unit_id}`,
        userCtx.currentPage && `Página actual: ${userCtx.currentPage}`,
    ].filter(Boolean).join(' | ');

    const legalKnowledge = needsLegalContext(message, session) ? COCO_LEGAL_KNOWLEDGE : '';
    const reservation = isResuming ? undefined : reservationIntent(message);
    const readOnly = !isResuming && userCtx.role !== 'system' && requestsReadOnly(message);
    const requiredMutation = requiredMutationTool(message, userCtx.role);
    // Memoria entre sesiones: hechos durables que CoCo recuerda de esta persona.
    const memoryContext = isResuming ? '' : await loadCoCoMemoryContext({
        userId: userCtx.user_id,
        communityId: userCtx.community_id,
        role: userCtx.role,
        message,
    });
    // Proactividad: estado actual relevante (deuda, morosidad). Solo en el primer
    // turno de la conversación, para no consultar la base en cada mensaje.
    const isFirstTurn = !(session?.conversation && session.conversation.length > 0);
    const proactiveContext = isFirstTurn && !isResuming ? await getProactiveContext(userCtx) : '';
    let communityContext = '';
    if (userCtx.community_id && userCtx.role === 'admin') {
        const { count, error } = await getSupabaseAdmin()
            .from('units')
            .select('id', { count: 'exact', head: true })
            .eq('community_id', userCtx.community_id);
        if (!error && count !== null) {
            communityContext = `Datos actuales de esta comunidad: ${count} unidades registradas. Si preguntan cuántos sitios, casas o unidades hay, usa esta cifra y aclara que corresponde a las unidades registradas en Convive.`;
        }
    }
    // Todo lo que varía por request (ley, memoria, proactivo, contexto del usuario)
    // va DESPUÉS del prefijo cacheado; si se colara antes invalidaría la cache.
    // Mapa de la plataforma: solo la pantalla actual (el resto, vía get_platform_guide).
    // WhatsApp no tiene pantalla actual, pero igual recibe la regla de uso.
    const platformContext = buildPlatformContext(userCtx.currentPage, userCtx.role);
    // Modo vecino: comunidad sin administrar; no hay gastos, reservas ni avisos.
    const { neighborMode, blockedByModules, lake } = await communityMode(userCtx.community_id, userCtx.user_id);
    // Comunidad junto a un lago: embarcaciones y avisos de temporada.
    const lakeContext = lake
        ? `Esta comunidad es un condominio de casas junto a un lago: no hay torres ni pisos (cada unidad es una casa); hay muelle, rampa de botes, quincho, sede y canchas. Las embarcaciones se registran en /embarcaciones. Si la administración quiere avisar algo de temporada, propón una de estas plantillas, adáptala y prográmala con schedule_community_notice:\n- ${LAKE_SEASON_NOTICES.join('\n- ')}`
        : '';
    // Aplicar la misma restricción al ofrecer y al procesar herramientas, incluso
    // si el modelo repite una llamada de un turno anterior.
    const personalAccount = userCtx.role === 'resident' && !userCtx.community_id;
    const allowedInTurn = (name: string) => (personalAccount ? PERSONAL_CHAT_TOOLS.has(name) : !PERSONAL_ONLY_TOOLS.has(name))
        && !(readOnly && MUTATING_TOOLS.has(name))
        && !(name === 'create_reservation' && (reservation === 'agenda' || reservation === 'query'))
        && !(personalQuote && (name.includes('supermarket_group_order') || name === 'save_shopping_list'));
    const offeredTool = (name: string) => allowedInTurn(name) && isToolOfferedFor(name, userCtx.role, userCtx.channel)
        && !(neighborMode && NEIGHBOR_MODE_BLOCKED_TOOLS.has(name))
        && !blockedByModules.has(name);
    const agendaQuery = reservation === 'agenda' && !requiredMutation && offeredTool('list_community_agenda');
    const debtRead = isResuming || requiredMutation ? undefined : debtReadTool(message, userCtx) ?? ownStatusReadTool(message, userCtx);
    const requiredTool = agendaQuery ? 'list_community_agenda'
        : requiredMutation && offeredTool(requiredMutation) ? requiredMutation
        : debtRead && offeredTool(debtRead) ? debtRead : undefined;
    const offeredTools = TOOL_DEFINITIONS.filter(tool => offeredTool(tool.name)) as { name: string; description: string; input_schema: Record<string, unknown> }[];
    const loaded = loadTools(offeredTools);
    const volatileSystem = [
        personalAccount ? 'Cuenta personal sin comunidad vinculada. Puedes comparar productos por tienda, llevar sus cuentas de luz, agua y gas, y pedir cotizaciones a técnicos. Para funciones del condominio explica cómo vincular una comunidad.' : '',
        agendaQuery ? 'Consulta la agenda y filtra por el período solicitado. Si también pregunta por votaciones activas, consulta list_active_polls antes de responder. No propongas una reserva.' : '',
        personalQuote ? 'Compara los precios con compare_shopping_list o, para optimizar, optimize_shopping_list. Si hay productos en el mensaje, usa body con sus cantidades, grados y formatos, sin usar una lista guardada ni pedidos grupales.' : '',
        legalKnowledge,
        memoryContext,
        proactiveContext,
        communityContext,
        lakeContext,
        platformContext,
        contextLine ? `**Contexto del usuario:** ${contextLine}` : '',
        options.turnContext || '',
        neighborMode ? NEIGHBOR_MODE_PROMPT : '',
        // Claude ya no admite obligar una herramienta: se le indica y, si no la llama, se le insiste una vez.
        requiredTool ? `Este mensaje se resuelve con la herramienta ${requiredTool}: llámala antes de responder. Si te falta un dato obligatorio que no está en la conversación, pregunta solo por ese dato. No digas que quedó hecho sin su resultado.` : '',
        !isResuming && session?.conversation.length && isStaleConversation(session.last_activity)
            ? 'Los mensajes anteriores de esta conversación son de hace más de media hora. Sus cifras y estados pueden haber cambiado: vuelve a consultarlos antes de darlos como actuales.' : '',
        userCtx.channel === 'whatsapp' ? WHATSAPP_CHANNEL_PROMPT : '',
    ].filter(Boolean);

    // Solo para estimar el presupuesto antes de la llamada.
    const systemPrompt = [COCO_SYSTEM_PROMPT, ...volatileSystem].join('\n\n');
    const systemPromptTokens = estimateTokensFromText(systemPrompt) + estimateTokensFromText(loaded.index);

    // Prompt caching: COCO_SYSTEM_PROMPT es idéntico byte a byte en toda la app y
    // el orden de render es tools -> system -> messages, así que el breakpoint en
    // el último bloque fijo cachea juntos las herramientas cargadas, el prompt
    // maestro y la lista de diferidas (igual para todos los de un mismo rol).
    const systemBlocks: Anthropic.TextBlockParam[] = [
        // 1 h y no 5 min: con poco tráfico por comunidad la caché corta expiraba entre
        // preguntas y cada una volvía a pagar el prefijo entero (escribir 1 h cuesta 2×, se
        // recupera con la segunda lectura dentro de la hora).
        ...(loaded.index ? [{ type: 'text' as const, text: COCO_SYSTEM_PROMPT }] : []),
        { type: 'text', text: loaded.index || COCO_SYSTEM_PROMPT, cache_control: { type: 'ephemeral', ttl: '1h' } },
        ...volatileSystem.map(text => ({ type: 'text' as const, text })),
    ];

    /** Resumen de las acciones recién aprobadas, cuando el ciclo sigue después de ellas. */
    let resumeSummary = '';
    if (isResuming) {
        // 3a. Resolver la tanda de tool_use pendiente (el último turno del historial).
        const pausedTurn = history[history.length - 1];
        const pendingToolUses = Array.isArray(pausedTurn?.content)
            ? (pausedTurn.content as Anthropic.ContentBlock[]).filter(
                (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use'
            )
            : [];
        const mutatingPendingToolUses = pendingToolUses.filter(toolUse => MUTATING_TOOLS.has(toolUse.name));
        const expectedResolutionIds = new Set(mutatingPendingToolUses.map(toolUse => toolUse.id));
        const providedResolutionIds = Object.keys(effectiveResolutions || {});

        if (mutatingPendingToolUses.length === 0) {
            throw new CoCoPendingResolutionError('No hay una accion pendiente de confirmacion en esta conversacion.');
        }
        if (
            providedResolutionIds.length !== expectedResolutionIds.size
            || providedResolutionIds.some(id => !expectedResolutionIds.has(id))
        ) {
            throw new CoCoPendingResolutionError('Debes aprobar o rechazar explicitamente cada accion pendiente.');
        }

        const resolvedResults = await Promise.all(
            pendingToolUses.map(async (tu) => {
                const resolution = effectiveResolutions?.[tu.id];
                if (MUTATING_TOOLS.has(tu.name) && resolution !== 'approved') {
                    await auditRejectedTool(tu, userCtx);
                    // La imagen del chat que iba al perfil de un maestro no se queda guardada.
                    const attachmentId = (tu.input as Record<string, unknown>)?.attachment_id;
                    if (ATTACHMENT_TOOLS.has(tu.name) && userCtx.user_id && typeof attachmentId === 'string') {
                        await discardChatAttachment(userCtx.user_id, attachmentId).catch(() => undefined);
                    }
                    options.onSignal?.({ type: 'rejected' });
                    return {
                        toolUse: tu,
                        resolution: 'rejected' as const,
                        result: { error: 'El usuario rechazo esta accion. No se ejecuto.' },
                    };
                }
                const result = MUTATING_TOOLS.has(tu.name)
                    ? await executeAuditedTool(tu, userCtx, 'user_confirmation')
                    : await executeRead(tu, userCtx);
                options.onSignal?.({ type: 'tool', name: tu.name, ok: !resultFailed(result), writes: MUTATING_TOOLS.has(tu.name) });
                return {
                    toolUse: tu,
                    resolution: 'approved' as const,
                    result,
                };
            })
        );

        const toolResults: Anthropic.ToolResultBlockParam[] = resolvedResults.map(resolved => toolResultBlock(resolved.toolUse.id, resolved.result));
        history.push({ role: 'user', content: toolResults });

        const summaries = resolvedResults
            .filter(resolved => MUTATING_TOOLS.has(resolved.toolUse.name))
            .map(resolved => {
                const { title } = describePendingAction(
                    resolved.toolUse.name,
                    resolved.toolUse.input as Record<string, unknown>,
                );
                if (resolved.resolution === 'rejected') return `${title}: rechazada. No se realizaron cambios.`;
                return resultFailed(resolved.result)
                    ? `${title}: no se pudo completar. ${resultDescription(resolved.result, 'La operacion fallo.')}`
                    : `${title}: completada. ${resultDescription(resolved.result, 'La operacion se ejecuto correctamente.')}`;
            });
        // Las credenciales (enlace del portal de un maestro) se muestran en esta
        // respuesta y no quedan en el historial guardado de la conversación.
        const credentials = resolvedResults
            .filter(resolved => resolved.resolution === 'approved' && !resultFailed(resolved.result))
            .map(resolved => credentialReply(resolved.result))
            .filter(Boolean);
        const summary = summaries.join('\n');
        // Si se aprobó algo, el ciclo sigue: el modelo ve la llamada y su
        // resultado reales y pasa al paso siguiente del pedido (otra lectura, otra
        // tarjeta o la respuesta final). Antes el turno terminaba aquí con solo
        // el resumen y el historial perdía la llamada; ante un "sigue", el modelo
        // volvía a proponer la misma escritura (CoCo-Bench, 07-12-2026: C1, C3 y
        // F1). Con todo rechazado o con una credencial en el resultado (se
        // muestra una sola vez), se mantiene el cierre con resumen.
        const anyApproved = resolvedResults.some(resolved => MUTATING_TOOLS.has(resolved.toolUse.name) && resolved.resolution === 'approved');
        const singlePoll = resolvedResults.length === 1 && resolvedResults[0].toolUse.name === 'create_poll';
        if (!anyApproved || credentials.length || singlePoll) {
            const reply = credentials.length ? `${summary}\n\n${credentials.join('\n\n')}` : summary;
            const storedReply = credentials.length
                ? `${summary}\n\n(El enlace se muestra una sola vez en el chat y no queda guardado. Si se pierde, pide uno nuevo.)`
                : summary;
            const updatedHistory: ConversationMessage[] = [
                ...baseConversation,
                { role: 'assistant', content: storedReply },
            ];
            return { reply, storedReply, updatedHistory };
        }
        resumeSummary = summary;
    } else {
        // 3b. Agregar mensaje del usuario al historial
        const documents = [...(options.legalDocument ? [options.legalDocument] : []), ...(options.legalDocuments || [])];
        const images = [...(options.image ? [options.image] : []), ...(options.images || [])];
        const documentText = documents.map((document, index) => documentTurnNote(document, index, documents.length)).join('');
        const failureNote = attachmentFailuresTurnNote(options.attachmentFailures || []);
        const content = buildUserContent(`${message}${documentText}${failureNote}`, images);
        const pages = documents.flatMap(document => document.pageImages || []);
        const pdfs = documents.filter(document => document.visualPdf);
        const extraBlocks = [
            ...pages.map((_, index) => ({ type: 'text' as const, text: `Página visual ${index + 1} del documento aportado:` })),
            ...pages.map(page => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: page.mediaType, data: page.data } })),
            ...pdfs.map(document => ({
                type: 'document' as const,
                title: document.name,
                source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: document.visualPdf! },
            })),
        ];
        history.push({ role: 'user', content: extraBlocks.length ? [
            ...(typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content),
            ...extraBlocks,
        ] : content });
    }

    // 4. Loop agéntico
    let activeGuide: PlatformGuideResult | undefined;
    let otherToolUsed = false;
    let rounds = 0;
    type ModelRound = {
        content: Anthropic.ContentBlock[];
        stop_reason: Anthropic.Message['stop_reason'];
        usage: {
            input_tokens: number; output_tokens: number;
            cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null;
            cache_creation?: { ephemeral_5m_input_tokens?: number } | null;
        };
    };
    // Con OPENAI_API_KEY, OpenAI va primero. COCO_CHAT_PROVIDER=anthropic usa Claude
    // en el chat sin quitar esa clave, que también ocupan otras funciones.
    let useOpenAi = Boolean(process.env.OPENAI_API_KEY)
        && !(process.env.COCO_CHAT_PROVIDER?.trim() === 'anthropic' && process.env.ANTHROPIC_API_KEY);
    // Si una ronda se corta por largo sin dejar texto (p. ej. a mitad de una
    // herramienta), se repite una sola vez pidiendo responder en texto.
    let lengthRetry = false;
    let lengthRetried = false;
    // Rondas agotadas con consultas hechas: una última llamada, solo texto, para
    // cerrar con lo obtenido. La vía que responde dentro del webhook no alcanza.
    let wrapUp: 'no' | 'pending' | 'done' = 'no';
    // Saludos y preguntas de "dónde está" van al modelo liviano (lightTurn.ts).
    const lightTurn = isLightTurn({
        message,
        resuming: isResuming,
        attachments: (options.image ? 1 : 0) + (options.images?.length ?? 0) + (options.legalDocument ? 1 : 0) + (options.legalDocuments?.length ?? 0),
        // Leer la deuda es una sola consulta: el modelo liviano basta.
        requiredTool: requiredTool && requiredTool !== debtRead ? requiredTool : null,
    });
    const anthropicModel = lightTurn ? LIGHT_COCO_MODEL : MODEL;
    // Haiku 5.5 piensa por defecto: en lo simple no hace falta y no deja bloques de razonamiento en el historial.
    // El modelo grande razona siempre; el esfuerzo va explícito porque cada versión trae otro por defecto.
    const modelOptions = lightTurn
        ? { thinking: { type: 'disabled' as const }, max_tokens: MAX_OUTPUT_TOKENS }
        : { output_config: { effort: 'medium' as const }, max_tokens: MAX_THINKING_OUTPUT_TOKENS };
    // El modelo respondió sin llamar la herramienta que el mensaje pedía: se insiste una sola vez.
    let toolNudge: 'no' | 'pending' | 'done' = 'no';

    // Con una acción pedida, el texto se revisa antes de mostrarlo: podría decir "listo" sin haberla hecho.
    const showLive = Boolean(options.onLive) && !(requiredTool && requiredTool === requiredMutation);
    /** Lo aprobado ya se ejecutó: queda a la vista mientras CoCo sigue. */
    const done = resumeSummary ? `${resumeSummary}\n\n` : '';
    const showStatus = (label: string) => options.onLive?.({ type: 'status', label, ...(done ? { keep: done } : {}) });
    if (done) options.onLive?.({ type: 'text', delta: done });

    /** Una llamada al modelo: presupuesto, proveedor y registro de consumo. */
    const askModel = async (): Promise<ModelRound> => {
        const forceText = lengthRetry || wrapUp === 'pending';
        lengthRetry = false;
        const askClaude = () => {
            const known = withKnownReferences(history, loaded.searchable);
            const params = {
                model: anthropicModel,
                ...modelOptions,
                system: systemBlocks,
                // La caché por ronda no sirve en saludos ni en la ronda de cierre.
                messages: lightTurn || forceText ? known : withRoundCache(known),
                tools: loaded.tools,
                ...(forceText ? { tool_choice: { type: 'none' as const } } : {}),
            };
            if (!showLive) return anthropic.messages.create(params);
            const clean = createReplyCleaner();
            return anthropic.messages.stream(params)
                .on('text', delta => {
                    const fresh = clean(delta);
                    if (fresh) options.onLive?.({ type: 'text', delta: fresh });
                })
                .finalMessage();
        };
        let provider = useOpenAi ? 'openai' : 'anthropic';
        let model = useOpenAi ? OPENAI_MODEL : anthropicModel;
        const estimatedPromptTokens = systemPromptTokens + estimateHistoryTokens(history);
        const estimatedCompletionTokens = useOpenAi ? MAX_OUTPUT_TOKENS : modelOptions.max_tokens;

        await enforceAiBudget({
            communityId: userCtx.community_id,
            userId: userCtx.user_id,
            role: userCtx.role,
            module: 'coco.chat',
            provider,
            model,
            actionType: 'chat',
            estimatedPromptTokens,
            estimatedCompletionTokens,
        });

        const startedAt = Date.now();
        let response: ModelRound;
        try {
        response = useOpenAi ? await askOpenAi({
            apiKey: process.env.OPENAI_API_KEY!,
            model,
            systemPrompt,
            history,
            textOnly: forceText,
            tools: offeredTools,
            requiredTool: rounds === 0 ? requiredTool : undefined,
        }) : await askClaude();
        } catch (error) {
            const status = error && typeof error === 'object' && 'status' in error ? error.status : null;
            if (useOpenAi && status === 401 && process.env.ANTHROPIC_API_KEY) {
                console.warn('[CoCo] OpenAI rechazó su clave; se continúa con Anthropic en esta conversación.');
                useOpenAi = false;
                provider = 'anthropic';
                model = anthropicModel;
                await enforceAiBudget({
                    communityId: userCtx.community_id, userId: userCtx.user_id, role: userCtx.role,
                    module: 'coco.chat', provider, model, actionType: 'chat',
                    estimatedPromptTokens, estimatedCompletionTokens,
                });
                response = await askClaude();
            } else {
                throw error;
            }
        }

        const usage = response.usage;
        // input_tokens es SOLO el remanente no cacheado. El input real es la suma de
        // los tres campos; sin sumarlos, el control de presupuesto subcontaría casi
        // todo el prefijo apenas la cache empieza a acertar.
        const cacheWriteTokens = usage?.cache_creation_input_tokens ?? 0;
        const cacheReadTokens = usage?.cache_read_input_tokens ?? 0;
        const promptTokens = usage
            ? usage.input_tokens + cacheWriteTokens + cacheReadTokens
            : estimatedPromptTokens;
        const completionTokens = usage?.output_tokens ?? estimateTokensFromMessages(response.content);
        await recordAiUsage({
            communityId: userCtx.community_id,
            userId: userCtx.user_id,
            role: userCtx.role,
            module: 'coco.chat',
            provider,
            model,
            actionType: 'chat',
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
            estimatedCostCents: estimateAiCostCents({
                provider,
                model,
                promptTokens,
                completionTokens,
                cacheReadTokens,
                cacheWriteTokens,
                cacheWriteTtl: '1h',
                cacheWrite5mTokens: usage?.cache_creation?.ephemeral_5m_input_tokens ?? 0,
            }),
            status: 'success',
            metadata: {
                latencyMs: Date.now() - startedAt,
                stopReason: response.stop_reason,
                toolRounds: rounds,
                // El cupo diario cuenta la caché leída al 10 % (dailyTokensOf).
                cacheReadTokens,
            },
        });
        return response;
    };

    let response: ModelRound;
    let again = false;
    let ranTools = false;
    do {
        try {
            response = await askModel();
        } catch (error) {
            // Lo aprobado ya se ejecutó. Si el modelo se cae después, se informa eso:
            // decir que la acción "sigue pendiente" haría que la persona la repita.
            if (!resumeSummary) throw error;
            console.error('[CoCo] El modelo falló después de ejecutar una acción aprobada:', error);
            const reason = isAiBudgetExceededError(error) ? error.reason : 'Tuve un problema para seguir con el resto.';
            const reply = `${resumeSummary}\n\n${reason} Lo anterior ya quedó procesado: no hace falta repetirlo. Si faltaba algo más de tu pedido, escríbeme "sigue".`;
            options.onSignal?.({ type: 'unfinished' });
            return { reply, updatedHistory: closedHistory(reply) };
        }

        // Si Claude quiere usar herramientas
        if (response.stop_reason === 'tool_use' && wrapUp !== 'pending') {
            const toolUses = response.content.filter(
                (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use'
            );
            if (/\b(este mes|mes actual)\b/i.test(message)) {
                const currentMonth = chileMonthISO();
                for (const toolUse of toolUses) {
                    if (['get_payment_status', 'get_water_consumption', 'get_defaulters_list'].includes(toolUse.name)) {
                        toolUse.input = { ...(toolUse.input as Record<string, unknown>), month: currentMonth };
                    }
                }
            }
            otherToolUsed ||= toolUses.some(t => t.name !== 'get_platform_guide');
            const mutatingUses = toolUses.filter(tu => allowedInTurn(tu.name) && MUTATING_TOOLS.has(tu.name));

            if (mutatingUses.length > 0 && userCtx.role !== 'system') {
                // Alguna herramienta muta datos reales: pausamos TODA la tanda (aunque
                // venga mezclada con lecturas) y esperamos confirmación explícita del
                // usuario antes de ejecutar nada. Se persiste el turno tal cual (con los
                // tool_use crudos) para poder resolverlo despues en una llamada RESUME.
                const permitted = toolUses.filter(tu => allowedInTurn(tu.name));
                const pendingActions = pendingActionsFrom(permitted);

                const updatedHistory: ConversationMessage[] = [
                    ...history.map(historyMessage => ({
                        role: historyMessage.role,
                        content: withoutHeavyBlocks(historyMessage.content as string | object[]),
                    })),
                    { role: 'assistant', content: response.content.filter(block => block.type !== 'tool_use' || allowedInTurn(block.name)) as unknown as object[] },
                ];

                return { reply: resumeSummary, updatedHistory, pendingActions };
            }

            // Agregar respuesta de asistente con los tool_use blocks al historial
            history.push({ role: 'assistant', content: response.content });

            // Ninguna herramienta de esta tanda muta datos: se ejecutan de inmediato.
            showStatus(toolProgressLabel(toolUses.map(toolUse => toolUse.name)));
            const toolResults = await Promise.all(
                toolUses.map(async (tu) => {
                    if (!allowedInTurn(tu.name)) return {
                        type: 'tool_result' as const, tool_use_id: tu.id,
                        content: 'Acción fuera de la consulta. No se ejecutó. Responde solo con las lecturas solicitadas.',
                        is_error: true,
                    };
                    const result = MUTATING_TOOLS.has(tu.name)
                        ? await executeAuditedTool(tu, userCtx, 'system_automation')
                        : await executeRead(tu, userCtx);
                    if (tu.name === 'get_platform_guide' && result && typeof result === 'object' && 'resultados' in result && Array.isArray(result.resultados)) {
                        activeGuide = result as PlatformGuideResult;
                    }
                    options.onSignal?.({ type: 'tool', name: tu.name, ok: !resultFailed(result), writes: MUTATING_TOOLS.has(tu.name) });
                    return toolResultBlock(tu.id, result);
                })
            );

            // Agregar resultados al historial para la siguiente ronda
            ranTools = true;
            history.push({ role: 'user', content: toolResults });
        } else if (response.stop_reason === 'pause_turn') {
            // La búsqueda de herramientas quedó a medias del lado de Anthropic: se devuelve tal cual y sigue.
            showStatus(toolProgressLabel([]));
            history.push({ role: 'assistant', content: response.content });
        } else if (requiredTool && !useOpenAi && rounds === 0 && toolNudge === 'no' && response.stop_reason === 'end_turn') {
            toolNudge = 'pending';
            showStatus(toolProgressLabel([requiredTool]));
            history.push(
                { role: 'assistant', content: response.content },
                { role: 'user', content: `[Aviso del sistema, no lo escribió la persona] No llamaste a ${requiredTool}. Si tienes los datos, llámala ahora. Si falta uno obligatorio, haz solo esa pregunta.` },
            );
        } else if (response.stop_reason === 'max_tokens' && !lengthRetried && !useOpenAi && !textOf(response.content)) {
            lengthRetry = true;
            lengthRetried = true;
            history.push({ role: 'user', content: 'Tu respuesta anterior se cortó por largo antes de llegar al texto. Responde ahora directamente en texto, sin herramientas y en no más de 500 palabras: lo esencial, lo que falta y lo que hay que revisar.' });
        }

        const nudging = toolNudge === 'pending';
        if (nudging) toolNudge = 'done';
        const paused = response.stop_reason === 'pause_turn';
        again = nudging || paused || response.stop_reason === 'tool_use' || lengthRetry;
        rounds++;
        if (wrapUp === 'pending') wrapUp = 'done';
        else if (response.stop_reason === 'tool_use' && rounds >= maxToolRounds && !userCtx.syncReply) {
            wrapUp = 'pending';
            const results = history[history.length - 1];
            if (Array.isArray(results.content)) results.content.push({ type: 'text', text: WRAP_UP_NOTE });
        }
    } while (wrapUp === 'pending' || (wrapUp === 'no' && again && rounds < maxToolRounds));

    // Se agotaron las rondas de herramientas sin que el modelo produjera una
    // respuesta final: mejor un mensaje honesto que un reply vacio y silencioso.
    if (response.stop_reason === 'tool_use' || response.stop_reason === 'pause_turn') {
        const unfinished = 'Alcancé a hacer varias consultas, pero no a terminar la respuesta. Escríbeme "sigue" y continúo desde ahí.';
        const reply = resumeSummary ? `${resumeSummary}\n\n${unfinished}` : unfinished;
        options.onSignal?.({ type: 'unfinished' });
        return { reply, updatedHistory: closedHistory(reply) };
    }

    // 5. Extraer texto final
    const rawText = textOf(response.content);

    // 6. Extraer comando de navegación y acción (UI)
    const navMatch = rawText.match(/NAVEGAR:(\/[a-zA-Z0-9/_-]+)/);
    let navigate = navMatch?.[1];
    
    const actMatch = rawText.match(/CMD:([A-Z_]+)/);
    let action = actMatch?.[1];
    // LOGOUT ends the user's session — never trust it from model output alone
    // (a prompt-injection payload in tool-result content could otherwise force
    // it). Only honor it if the user's own message plausibly asked for it.
    if (action === 'LOGOUT' && !/cerrar sesi[oó]n|cierra mi sesi[oó]n|me voy|logout|salir de (la cuenta|mi cuenta)/i.test(message)) {
        action = undefined;
    }

    let reply = cleanReplyText(rawText).trim();

    if (response.stop_reason === 'max_tokens') {
        reply = reply
            ? `${reply}${CUT_OFF_NOTE}`
            : 'El documento me dio para una respuesta más larga de la que puedo escribir de una vez. Pídeme una parte concreta (por ejemplo, "qué dice sobre gastos comunes" o "qué falta") y te respondo.';
    }

    if (response.stop_reason === 'refusal' && !reply) {
        options.onSignal?.({ type: 'unfinished' });
        reply = 'No puedo ayudarte con ese pedido. Si es sobre tu edificio o tu cuenta, cuéntamelo de otra forma y lo vemos.';
    }

    // Se pidió una acción y no hubo tarjeta: vale una pregunta por el dato que falta, o una
    // respuesta apoyada en una consulta ("ese día no hay cupo") o un "no puedo" con su razón. Nunca decir que se hizo.
    const honestAnswer = !useOpenAi && !CLAIMS_DONE.test(reply) && (reply.includes('?') || ranTools || DECLINES.test(reply));
    if (requiredTool && requiredTool === requiredMutation && !honestAnswer) {
        options.onSignal?.({ type: 'unfinished' });
        reply = 'No pude preparar la accion solicitada con datos verificables. No se realizaron cambios; intenta nuevamente.';
    }

    if (resumeSummary) reply = reply ? `${resumeSummary}\n\n${reply}` : resumeSummary;

    // 7. Actualizar historial: la respuesta limpia y lo que se consultó para llegar a ella.
    if (activeGuide && !otherToolUsed && !action) {
        const guide = activeGuide;
        const destination = guideDestination(guide, navigate, reply);
        const entry = guide.resultados.find(s => s.ruta === destination);
        if (entry && !reply.includes('](' + entry.ruta + ')')) reply += '\n\n[Abrir ' + entry.titulo + '](' + entry.ruta + ')';
        navigate = destination;
    }
    return { reply, navigate, action, updatedHistory: closedHistory(reply) };
}

function textOf(content: Anthropic.ContentBlock[]): string {
    return content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map(b => b.text)
        .join('');
}
