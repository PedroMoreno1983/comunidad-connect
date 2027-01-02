/**
 * /api/coco/route.ts — CoCo IA
 * Reemplaza la implementación Gemini por Claude con tool use + sesiones persistentes.
 */

import { after, NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { pollProposal, pollHelp } from '@/lib/coco/pollProposal';
import { askCoCo, CoCoPendingResolutionError, restorePendingActions, type CoCoImageAttachment, type CoCoImageMediaType, type CoCoTurnDocument } from '@/lib/coco/agent';
import { MAX_CHAT_ATTACHMENTS, MAX_CHAT_IMAGES_TOTAL_CHARS, attachmentSummary, documentTextShare } from '@/lib/coco/chatAttachmentRules';
import { parseAttachmentFailures } from '@/lib/coco/attachmentFailures';
import { MAX_VISUAL_PDF_BYTES, discardVisualPdf, isOwnVisualPdfPath, loadVisualPdf } from '@/lib/coco/communityDocuments';
import { isConversationClosing, learnFromClosing, linesFromConversation } from '@/lib/coco/learnFromChat';
import { STREAM_CONTENT_TYPE } from '@/lib/coco/liveReply';
import type { CoCoApiResponse, CoCoChatMessage, CoCoResolutions, CoCoStreamEvent } from '@/lib/types';
import { COCO_SYSTEM_PROMPT } from '@/lib/coco/system-prompt';
import { getSession, saveDeliveredTurn, type SessionData } from '@/lib/coco/session-store';
import { checkDistributedRateLimitBySubject, enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { allowanceNotice, enforceAiBudget, estimateAiCostCents, estimateTokensFromText, getPersonAllowance, isAiBudgetExceededError, recordAiUsage } from '@/lib/ai/budget';
import { defaultChatKey, getWebChatProfile } from '@/lib/coco/webChatProfile';
import { getCoCoNavigationForRole } from '@/lib/coco/navigation';
import { resolveAiModel } from '@/lib/ai/modelRouter';
import { runDeepSeekToolLoop } from '@/lib/ai/deepseek';
import { fallbackToolsForRole, isFallbackReadOnlyTool, type AnthropicStyleTool } from '@/lib/ai/toolBridge';
import { TOOL_DEFINITIONS, describePendingAction, executeTool, isToolAllowedForRole } from '@/lib/coco/tools';
import { isActiveCommitteeMember } from '@/lib/finance/committeeMembers';
import { committeeGuideForMember, moduleHelp, liderLabHelp, buildPlatformContext, describeScreen, isGroceryQuestion, searchPlatformMap } from '@/lib/coco/platformMap';
import { parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import { shoppingListFromConversation } from '@/lib/coco/shoppingConversation';
import { inferNavigation, isGoIntent, recentAssistantTexts } from '@/lib/coco/navigationIntent';
import { SHOPPING_COMPARE_INTENT, latestShoppingListLink, recentSavedListId, supermarketListLink } from '@/lib/coco/shoppingTools';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { attachmentNote, ATTACHMENT_TOOLS, canAttachToProviders, chatAttachmentAvailable, currentChatAttachment, stashChatImage, withAttachmentPreviews } from '@/lib/coco/chatAttachments';
import { recordUsageSignal } from '@/lib/coco/usageSignals';
import { parseQuickShoppingQuote, quoteLatestSavedShoppingList } from '@/lib/coco/quickShoppingQuote';
import { personalPriceQuery, requestsReadOnly } from '@/lib/coco/turnIntent';
import { splitForModel } from '@/lib/coco/turnMemory';
import { classifyTurn, recordTurnOutcome, type CocoTurnSignal, type OutcomeInput } from '@/lib/coco/turnOutcomes';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
// Un PDF escaneado que el modelo lee con visión (40 páginas) tarda más que un mensaje normal.
export const maxDuration = 300;

function threadKey(userId: string, threadId: unknown, communityId: string): string | null {
    if (threadId === undefined || threadId === null || threadId === 'legacy') return defaultChatKey(userId, communityId);
    if (typeof threadId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(threadId)) return null;
    return `web:${userId}:${threadId}`;
}

export async function GET(request: NextRequest) {
    const profile = await getWebChatProfile();
    if (!profile) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    const key = threadKey(profile.id, request.nextUrl.searchParams.get('threadId'), profile.community_id);
    if (!key) return NextResponse.json({ error: 'Conversación inválida' }, { status: 400 });
    const session = await getSession(key);
    if (!session || session.user_context.community_id !== profile.community_id) {
        return NextResponse.json({ messages: [] });
    }
    const messages: CoCoChatMessage[] = session.conversation.flatMap((turn, index) =>
        typeof turn.content === 'string' && turn.content.trim()
            ? [{ id: `history-${index}`, role: turn.role, text: turn.content }]
            : [],
    );
    const pendingActions = await withAttachmentPreviews(profile.id, restorePendingActions(session));
    if (pendingActions.length) messages.push({
        id: 'history-pending', role: 'assistant', text: 'Antes de continuar, revisa esta acción pendiente:',
        pendingActions,
    });
    return NextResponse.json({ messages }, { headers: { 'Cache-Control': 'private, no-store' } });
}
const GEMINI_MODELS = [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro',
];

function sanitize(value: unknown, max: number): string {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, max);
}

/** Valida el objeto { toolUseId: 'approved' | 'rejected' } que manda el cliente al confirmar/rechazar. */
function parseResolutions(value: unknown): CoCoResolutions | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const entries = Object.entries(value as Record<string, unknown>);
    if (
        entries.length === 0
        || entries.some(([id, decision]) => !id.trim() || (decision !== 'approved' && decision !== 'rejected'))
    ) return null;
    return Object.fromEntries(entries) as CoCoResolutions;
}

const SUPPORTED_IMAGE_MEDIA_TYPES: CoCoImageMediaType[] = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const MAX_IMAGE_BASE64_CHARS = 7_000_000;

type ParsedLegalDocument = Omit<CoCoTurnDocument, 'visualPdf'> & { pageImages: CoCoImageAttachment[]; visualPdfPath?: string };

/** Un documento ya leído por /api/coco/legal-document. `invalid` si viene mal formado. */
function parseLegalDocument(raw: unknown): ParsedLegalDocument | 'invalid' {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'invalid';
    const value = raw as Record<string, unknown>;
    const pageImages = Array.isArray(value.pageImages) ? value.pageImages : [];
    if (pageImages.length > 2 || pageImages.some((item: unknown) => typeof item !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item) || item.length > 2_500_000)) {
        return 'invalid';
    }
    if (typeof value.name !== 'string' || typeof value.text !== 'string') return 'invalid';
    const pageCount = Number(value.pageCount);
    const document: ParsedLegalDocument = {
        name: sanitize(value.name, 120),
        text: sanitize(value.text, 35_000),
        truncated: value.truncated === true,
        pageCount: Number.isInteger(pageCount) && pageCount >= 0 && pageCount <= 1000 ? pageCount : 0,
        pageImages: (pageImages as string[]).map(item => ({ mediaType: 'image/png' as const, data: item.slice('data:image/png;base64,'.length) })),
        documentId: typeof value.documentId === 'string' && /^[0-9a-f-]{36}$/i.test(value.documentId) ? value.documentId : undefined,
        visualPdfPath: typeof value.visualPdfPath === 'string' ? value.visualPdfPath : undefined,
    };
    if (!document.name || (!document.text && !document.pageImages.length && !document.visualPdfPath)) return 'invalid';
    return document;
}

/** El texto de cada documento se reparte para que varios quepan en el turno. */
function shareDocumentText(documents: ParsedLegalDocument[]): ParsedLegalDocument[] {
    const share = documentTextShare(documents.length);
    return documents.map(document => document.text.length > share
        ? { ...document, text: document.text.slice(0, share), truncated: true }
        : document);
}

function parseImageAttachment(value: unknown): CoCoImageAttachment | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    const match = value.match(/^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
        throw new Error('INVALID_IMAGE_ATTACHMENT');
    }

    const mediaType = match[1] as CoCoImageMediaType;
    const data = match[2];

    if (!SUPPORTED_IMAGE_MEDIA_TYPES.includes(mediaType) || data.length > MAX_IMAGE_BASE64_CHARS) {
        throw new Error('INVALID_IMAGE_ATTACHMENT');
    }

    return { mediaType, data };
}

interface CoCoFallbackContext {
    name: string;
    role: string;
    currentPage: string;
    userId?: string;
    communityId?: string;
    recentConversation?: CoCoChatMessage[];
}

function buildFallbackPrompt(message: string, context: CoCoFallbackContext): string {
    const history = (context.recentConversation || []).slice(-8)
        .map(turn => `${turn.role === 'assistant' ? 'CoCo' : 'Usuario'}: ${turn.text}`)
        .join('\n');
    return `${COCO_SYSTEM_PROMPT}

${buildPlatformContext(context.currentPage, context.role)}

Contexto del usuario: Nombre: ${context.name || 'Usuario'} | Rol: ${context.role} | Página actual: ${context.currentPage}

Conversación reciente (continúa sin volver a saludar):\n${history}

Usuario dice: ${message}`;
}

/**
 * Extrae navegación y comando del texto crudo del modelo.
 *
 * Es compartido por todos los proveedores de respaldo a propósito: incluye la
 * guarda anti-inyección de LOGOUT, y duplicarla por proveedor es cómo se
 * termina con un camino que la tiene y otro que no.
 */
function parseFallbackReply(rawText: string, message: string) {
    const navMatch = rawText.match(/NAVEGAR:(\/[a-zA-Z0-9/_-]+)/);
    const actionMatch = rawText.match(/CMD:([A-Z_]+)/);
    let action = actionMatch?.[1];
    // Misma guarda que el camino principal de Claude: LOGOUT solo puede venir
    // del modelo si el mensaje de la persona plausiblemente lo pidió.
    if (action === 'LOGOUT' && !/cerrar sesi[oó]n|cierra mi sesi[oó]n|me voy|logout|salir de (la cuenta|mi cuenta)/i.test(message)) {
        action = undefined;
    }
    const reply = rawText
        .replace(/NAVEGAR:\/[a-zA-Z0-9/_-]+/g, '')
        .replace(/CMD:[A-Z_]+/g, '')
        .trim();
    return {
        reply: reply || 'No pude generar una respuesta clara.',
        navigate: navMatch?.[1],
        action,
    };
}

/**
 * Respaldo por DeepSeek. Es texto puro sin herramientas, o sea exactamente el
 * perfil que modelRouter.ts manda al nivel barato. Si no hay credencial o la
 * llamada falla, quien llama sigue con Gemini: el respaldo no puede quedarse
 * sin respaldo.
 */
async function askDeepSeekFallback(message: string, context: CoCoFallbackContext) {
    const routed = resolveAiModel('coco.chat.fallback');
    if (routed.provider !== 'deepseek') return null;

    const prompt = buildFallbackPrompt(message, context);
    const estimatedPromptTokens = estimateTokensFromText(prompt);

    await enforceAiBudget({
        communityId: context.communityId,
        userId: context.userId,
        role: context.role,
        module: 'coco.chat.fallback',
        provider: 'deepseek',
        model: routed.model,
        actionType: 'fallback',
        estimatedPromptTokens,
        estimatedCompletionTokens: 700,
    });

    // Herramientas de solo lectura: durante una caída del motor principal, el
    // respaldo puede responder "¿cuánto debo?" en vez de conversar sin datos.
    // Nada que escriba cruza — ver FALLBACK_READ_ONLY_TOOLS.
    const tools = fallbackToolsForRole(
        TOOL_DEFINITIONS as unknown as AnthropicStyleTool[],
        context.role,
        isToolAllowedForRole,
    );

    const startedAt = Date.now();
    const result = await runDeepSeekToolLoop({
        model: routed.model,
        system: `${COCO_SYSTEM_PROMPT}\n\n${buildPlatformContext(context.currentPage, context.role)}`,
        user: `Contexto del usuario: Nombre: ${context.name || 'Usuario'} | Rol: ${context.role} | Página actual: ${context.currentPage}\n\nConversación reciente (continúa sin volver a saludar):\n${(context.recentConversation || []).slice(-8).map(turn => `${turn.role === 'assistant' ? 'CoCo' : 'Usuario'}: ${turn.text}`).join('\n')}\n\nUsuario dice: ${message}`,
        tools,
        executeToolCall: (name, args) => {
            // Segunda barrera, además del filtro de arriba: si algún día alguien
            // amplía la lista sin pensar, esto sigue negando lo que escribe.
            if (!isFallbackReadOnlyTool(name)) {
                return Promise.resolve({ error: 'Herramienta no disponible en modo de respaldo.' });
            }
            return executeTool(name, args, {
                user_id: context.userId,
                community_id: context.communityId,
                role: context.role,
                currentPage: context.currentPage,
            });
        },
        maxTokens: 700,
    });

    await recordAiUsage({
        communityId: context.communityId,
        userId: context.userId,
        role: context.role,
        module: 'coco.chat.fallback',
        provider: 'deepseek',
        model: routed.model,
        actionType: 'fallback',
        promptTokens: result.promptTokens || estimatedPromptTokens,
        completionTokens: result.completionTokens,
        totalTokens: (result.promptTokens || estimatedPromptTokens) + result.completionTokens,
        estimatedCostCents: estimateAiCostCents({
            provider: 'deepseek',
            model: routed.model,
            promptTokens: result.promptTokens || estimatedPromptTokens,
            completionTokens: result.completionTokens,
        }),
        status: 'success',
        metadata: {
            latencyMs: Date.now() - startedAt,
            routedBecause: routed.reason,
            cachedPromptTokens: result.cachedPromptTokens,
        },
    });

    if (!result.text.trim()) return null;
    return parseFallbackReply(result.text, message);
}

/**
 * La cadena de respaldo completa, en orden de costo: DeepSeek si está
 * configurado, después Gemini, y al final la respuesta local sin modelo.
 *
 * El tope de presupuesto se propaga en vez de degradar: si la comunidad se
 * quedó sin cuota, seguir intentando con otro proveedor sería justamente lo
 * que el tope existe para impedir.
 */
/**
 * Destino final de una respuesta. Si el modelo no escribió NAVEGAR y la persona
 * pidió ir ("llévame ahí"), se deduce del mensaje o de lo último que dijo CoCo.
 * Al supermercado se va con la lista recién guardada o comparada. Se usa igual
 * en la respuesta normal y en las de respaldo, para que "llévame" funcione
 * también cuando CoCo responde en modo local.
 */
async function resolveNavigation(input: {
    message: string;
    navigate?: string;
    contextTexts: string[];
    conversation: Array<{ role: string; content: unknown }>;
    role: string;
    userId?: string;
}): Promise<{ navigate?: string; autoNavigate: boolean }> {
    let target = getCoCoNavigationForRole(input.navigate, input.role)
        ?? getCoCoNavigationForRole(inferNavigation(input.message, input.contextTexts, input.role), input.role);
    if (target === '/resident/supermercado' || target === '/resident/supermercado/comparador') {
        // Primero la lista de esta conversación (la que se guardó o comparó aquí);
        // la más reciente de la base solo si la conversación no nombra ninguna.
        const fromConversation = latestShoppingListLink(input.conversation);
        const recentId = fromConversation || !input.userId
            ? undefined
            : await recentSavedListId(supabaseAdmin, input.userId).catch(() => undefined);
        target = fromConversation ?? (recentId ? supermarketListLink(recentId) : target);
    }
    return { navigate: target, autoNavigate: Boolean(target) && isGoIntent(input.message) };
}

async function runCoCoFallback(message: string, context: CoCoFallbackContext) {
    const result = await fallbackResponse(message, context);
    if (/\bcreate_poll\s*\(/i.test(result.reply)) return { ...result, reply: pollHelp };
    return result;
}

async function fallbackResponse(message: string, context: CoCoFallbackContext) {
    if (context.role === 'admin' && /^\s*(?:crea|crear|publica|publicar)\s+(?:una\s+)?(?:votaci[oó]n|encuesta)\b/iu.test(message)) {
        return { reply: pollHelp, navigate: undefined };
    }
    try {
        const viaDeepSeek = await askDeepSeekFallback(message, context);
        if (viaDeepSeek) return viaDeepSeek;
    } catch (error) {
        if (isAiBudgetExceededError(error)) throw error;
        console.warn('[CoCo DeepSeek Fallback Error]', error);
    }

    if (!process.env.GEMINI_API_KEY) return buildLocalCoCoFallback(message, context);

    try {
        return await askGeminiFallback(message, context);
    } catch (error) {
        if (isAiBudgetExceededError(error)) throw error;
        console.warn('[CoCo Gemini Fallback Error]', error);
        return buildLocalCoCoFallback(message, context);
    }
}

async function askGeminiFallback(
    message: string,
    context: CoCoFallbackContext
) {
    if (!GEMINI_API_KEY) {
        throw new Error('Missing GEMINI_API_KEY');
    }

    const prompt = buildFallbackPrompt(message, context);

    const body = {
        contents: [
            {
                role: 'user',
                parts: [{ text: prompt }],
            },
        ],
        generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 700,
        },
    };

    const failures: string[] = [];
    const estimatedPromptTokens = estimateTokensFromText(prompt);
    const estimatedCompletionTokens = 700;

    for (const model of GEMINI_MODELS) {
        await enforceAiBudget({
            communityId: context.communityId,
            userId: context.userId,
            role: context.role,
            module: 'coco.chat.fallback',
            provider: 'gemini',
            model,
            actionType: 'fallback',
            estimatedPromptTokens,
            estimatedCompletionTokens,
        });

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const startedAt = Date.now();
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
            body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok) {
            const rawText: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const parsed = parseFallbackReply(rawText, message);
            const completionTokens = estimateTokensFromText(rawText);

            await recordAiUsage({
                communityId: context.communityId,
                userId: context.userId,
                role: context.role,
                module: 'coco.chat.fallback',
                provider: 'gemini',
                model,
                actionType: 'fallback',
                promptTokens: estimatedPromptTokens,
                completionTokens,
                totalTokens: estimatedPromptTokens + completionTokens,
                estimatedCostCents: estimateAiCostCents({
                    provider: 'gemini',
                    model,
                    promptTokens: estimatedPromptTokens,
                    completionTokens,
                }),
                status: 'success',
                metadata: { latencyMs: Date.now() - startedAt },
            });

            return parsed;
        }

        const errorMessage = data?.error?.message || res.statusText || 'Unknown Gemini error';
        await recordAiUsage({
            communityId: context.communityId,
            userId: context.userId,
            role: context.role,
            module: 'coco.chat.fallback',
            provider: 'gemini',
            model,
            actionType: 'fallback',
            promptTokens: estimatedPromptTokens,
            completionTokens: 0,
            totalTokens: estimatedPromptTokens,
            status: 'error',
            metadata: { latencyMs: Date.now() - startedAt, status: res.status },
            blockedReason: errorMessage,
        });
        failures.push(`[${model}]: ${res.status} - ${errorMessage}`);
    }

    throw new Error(`All Gemini configs failed: ${failures.join(' | ')}`);
}

export function buildLocalCoCoFallback(
    message: string,
    context: {
        name: string;
        role: string;
        currentPage: string;
        recentConversation?: CoCoChatMessage[];
    }
) {
    const text = message.toLowerCase();
    const page = context.currentPage || '';
    const lastAssistant = [...(context.recentConversation || [])].reverse().find(turn => turn.role === 'assistant')?.text || '';
    if (context.role === 'resident') {
        if (/\b(isapres?|fonasa|planes? de salud|coberturas? de salud|ahorrar en salud)\b/i.test(text)) {
            return {
                reply: 'En [Mi plan de salud](/resident/salud) puedes comparar tu plan, los copagos y las alternativas de tu región. Ingresa los datos ahí en privado, sin enviar tu cartola al chat.',
                action: 'HEALTH_GUIDE',
            };
        }
        if (/\bcartola\b/.test(text) && !/gastos? comunes?|banco|pago|cobros?|deuda/.test(text)) {
            return { reply: '¿Te refieres a la cartola de tu plan de salud o a la de gastos comunes?', action: 'CLARIFY_STATEMENT' };
        }
    }
    const groceryContext = /supermercado|lista de compras|arroz|carrito/i.test(lastAssistant) || /supermercado|lista de compras/i.test(page);
    const groceryItems = groceryContext && /[,;\n]/.test(message) ? parseGroupShoppingList(message, true) : [];
    if (groceryItems.length >= 2) {
        const names = groceryItems.map(item => item.term).join(', ');
        return {
            reply: `Anoté tu lista: ${names}. ¿Quieres que la guarde en tu supermercado? Si quieres comparar precios, dime también las cantidades y la tienda que prefieres.`,
            action: 'SHOPPING_LIST_DRAFT',
        };
    }

    // Admin: armar/emitir el gasto común del mes (egresos + prorrateo). Va PRIMERO
    // para que no lo intercepte el bloque legal ni, peor, la regla de Abasto
    // Comunitario (donde "gasto" matcheaba el keyword "gas").
    if (
        context.role === 'admin' &&
        (text.includes('egreso') || text.includes('prorrate') || text.includes('prorrata') ||
            text.includes('armar el gasto') || text.includes('emitir') || text.includes('cobros del mes') ||
            text.includes('gasto comun') || text.includes('gasto común') || text.includes('gastos comunes'))
    ) {
        return {
            reply: 'Para armar el gasto común del mes: en /admin/finanzas/egresos cargas los egresos del edificio (luz, agua, remuneraciones, mantención…), revisas el prorrateo entre las unidades y emites los cobros de una vez, cuadrado al peso. Las alícuotas de cada unidad se definen en /admin/units.',
            navigate: '/admin/finanzas/egresos',
            action: 'OPEN_COMMUNITY_BILLING',
        };
    }

    // "¿Cómo hago X?" / "¿Dónde está X?": pasos concretos desde el mapa de la
    // plataforma, antes de las reglas por palabra clave (que dan orientación
    // general o legal y no el paso a paso).
    // Una pregunta de reglas ("¿cómo corto el agua a un moroso?") sigue al bloque legal.
    const asksRules = /\b(ley|legal|reglamento|moros[oa]s?|morosidad|multa|sanci[oó]n|cortar|suspend\w*|c[aá]mara|datos personales|rut)\b/.test(text);
    const howTo = !asksRules && /\b(c[oó]mo|d[oó]nde|en qu[eé] (pantalla|parte|secci[oó]n|m[oó]dulo))\b/.test(text)
        ? searchPlatformMap(message, context.role, 1, context.currentPage)[0]
        : undefined;
    if (howTo) {
        return {
            reply: `${describeScreen(howTo, context.role)}\n\n[Abrir ${howTo.title}](${howTo.route})`,
            navigate: howTo.route,
            action: 'OPEN_PLATFORM_GUIDE',
        };
    }

    if (
        text.includes('ley') ||
        text.includes('copropiedad') ||
        text.includes('reglamento') ||
        text.includes('ruido') ||
        text.includes('moroso') ||
        text.includes('morosidad') ||
        text.includes('gasto comun') ||
        text.includes('gastos comunes') ||
        text.includes('administrador')
    ) {
        if (text.includes('dato') || text.includes('camara') || text.includes('cámara') || text.includes('rut') || text.includes('whatsapp')) {
            return {
                reply: 'Como orientación operativa, aplica minimización y acceso por rol. La Ley 21.719 exige tratar datos personales con finalidad, proporcionalidad, seguridad, transparencia y confidencialidad. No conviene exponer RUT, teléfonos, imágenes de cámaras, deudas o datos de contacto a vecinos no autorizados. Si es una solicitud formal de acceso, rectificación o eliminación, debe canalizarla Administración.',
                navigate: context.role === 'admin' ? '/admin/users' : '/profile',
                action: 'OPEN_PRIVACY_CONTEXT',
            };
        }

        if (text.includes('ruido') || text.includes('fiesta') || text.includes('molestia')) {
            return {
                reply: 'Como orientación operativa, la Ley 21.442 art. 27 protege la tranquilidad de la comunidad, pero antes de escalar a multa conviene intentar mediación activa. Te propongo ordenar el mensaje con Comunicación No Violenta: observación concreta, cómo te afecta, qué necesitas y una petición amable. Si hay reincidencia o riesgo, Administración puede aplicar reglamento y dejar trazabilidad. Esto no reemplaza asesoría jurídica.',
                navigate: context.role === 'admin' ? '/admin/convivencia' : context.role === 'resident' ? '/convivencia' : undefined,
                action: 'OPEN_MEDIATION_CNV',
            };
        }

        if (text.includes('moroso') || text.includes('morosidad') || text.includes('gasto comun') || text.includes('gastos comunes') || text.includes('corte') || text.includes('suspension')) {
            return {
                reply: 'Como orientación operativa, los gastos comunes se rigen por la Ley 21.442 arts. 31 y 32, y el aviso de cobro firmado por la administración tiene mérito ejecutivo. Para suspensión de servicios, el art. 36 exige tres o más cuotas morosas, autorización previa del comité y solicitud escrita del administrador; además, no se puede suspender electricidad a personas electrodependientes. Evita divulgar deudas de otros residentes fuera de perfiles autorizados.',
                navigate: context.role === 'admin' ? '/admin/finanzas' : '/resident/finances',
                action: 'OPEN_FINANCES',
            };
        }

        return {
            reply: 'Como orientación operativa, CoCo usa la Ley 21.442 de Copropiedad Inmobiliaria, su reglamento y la Ley 21.719 de datos personales. Para administrador: revisar inscripción vigente, rendición de cuentas, cobro y conservación de bienes comunes. Para convivencia: registrar hechos, aplicar reglamento y mantener trazabilidad. Para datos personales: mínimo dato necesario, finalidad clara y acceso por rol. No reemplazo asesoría legal, pero puedo ayudarte a ordenar el caso.',
            navigate: context.role === 'admin' || context.role === 'concierge' ? '/staff/training' : undefined,
            action: 'OPEN_LEGAL_GUIDANCE',
        };
    }

    if (text.includes('mediacion') || text.includes('mediación') || text.includes('cnv') || text.includes('convivencia') || text.includes('vecino dificil') || text.includes('vecino difícil')) {
        return {
            reply: 'Podemos resolverlo desde convivencia activa. En vez de partir con denuncia, usa el flujo CNV: hecho observable, sentimiento, necesidad y petición privada. CoCo puede redactar el mensaje para bajar defensividad y dejar trazabilidad si luego hace falta escalar.',
            navigate: context.role === 'admin' ? '/admin/convivencia' : context.role === 'resident' ? '/convivencia' : undefined,
            action: 'OPEN_MEDIATION_CNV',
        };
    }

    if (text.includes('solidaridad') || text.includes('fondo solidario') || text.includes('apoyo mutuo') || text.includes('cesant') || text.includes('jubil')) {
        return {
            reply: context.role === 'admin'
                ? 'Apoyo Mutuo ahora se gestiona dentro de Convivencia: puedes revisar la transparencia del fondo, resolver solicitudes confidenciales y supervisar la retribucion mediante tareas vecinales.'
                : 'Apoyo Mutuo ahora vive dentro de Convivencia. Alli puedes conocer el fondo, solicitar apoyo de forma confidencial y participar en tareas vecinales.',
            navigate: context.role === 'admin' ? '/admin/convivencia' : context.role === 'resident' ? '/convivencia' : undefined,
            action: 'OPEN_MUTUAL_SUPPORT',
        };
    }

    if (text.includes('taladro') || text.includes('ayuda mutua') || text.includes('banco de tiempo') || text.includes('apoyo mutuo') || text.includes('habilidad') || text.includes('router') || text.includes('paquete')) {
        return {
            reply: 'Eso calza con el Banco de Tiempo: vecinos que ofrecen ayuda no monetaria como herramientas, paquetes, apoyo digital o cuidados. Puedes publicar una oferta o pedir apoyo sin convertir todo en compra externa.',
            navigate: context.role === 'admin' ? '/admin/convivencia' : context.role === 'resident' ? '/convivencia' : undefined,
            action: 'OPEN_TIME_BANK',
        };
    }

    if (text.includes('compra colectiva') || text.includes('abasto') || text.includes('mayorista') || /\bgas\b/.test(text) || text.includes('bidon') || text.includes('bidón') || text.includes('limpieza')) {
        return {
            reply: 'Para eso está Abasto Comunitario: campañas de compra colectiva para ahorrar por volumen y coordinar entregas con menos fricción. Te puedo llevar a crear una campaña con proveedor, precio retail, precio comunitario y mínimo de participantes.',
            navigate: context.role === 'admin' ? '/admin/convivencia' : context.role === 'resident' ? '/convivencia' : undefined,
            action: 'OPEN_COLLECTIVE_PURCHASES',
        };
    }

    if (text.includes('huerto') || text.includes('reciclaje') || text.includes('mascota') || text.includes('proyecto comunitario') || text.includes('adulto mayor') || text.includes('tercera edad')) {
        return {
            reply: 'Eso pertenece a la Plaza Social: proyectos colectivos con impacto visible, participantes, necesidades y señales que CoCo puede detectar para formar grupos útiles. La idea es destacar cooperación, no solo quejas individuales.',
            navigate: context.role === 'admin' ? '/admin/convivencia' : context.role === 'resident' ? '/convivencia' : undefined,
            action: 'OPEN_COMMUNITY_PROJECTS',
        };
    }

    if (text.includes('agua') || text.includes('consumo') || page.includes('consumo')) {
        return {
            reply: 'Puedo ayudarte con control hídrico: revisa consumo mensual, unidades sin lectura y alertas de fuga. Si quieres actuar ahora, entra al módulo de Control Hídrico y prioriza las unidades con sobreconsumo.',
            navigate: context.role === 'admin' ? '/admin/consumo' : '/resident/consumo',
            action: 'OPEN_WATER_MODULE',
        };
    }

    if (text.includes('reserva') || text.includes('quincho') || text.includes('sala') || page.includes('amenities')) {
        return {
            reply: 'Para reservas, lo más rápido es elegir el espacio, fecha y horario disponible. Si hay conflicto, conviene proponer un segundo horario para no dejar la solicitud abierta.',
            navigate: '/amenities',
            action: 'OPEN_AMENITIES',
        };
    }

    if (text.includes('mantencion') || text.includes('mantenimiento') || text.includes('reparacion') || page.includes('mantenimiento')) {
        return {
            reply: 'Para mantenimiento, registra el caso con ubicación, urgencia, evidencia y responsable. Si hay riesgo a personas o bienes, trátalo como alta prioridad y escala a administración.',
            navigate: context.role === 'admin' ? '/admin/mantenimiento' : '/resident/cases',
            action: 'OPEN_MAINTENANCE',
        };
    }

    if (text.includes('gasto') || text.includes('pago') || text.includes('finanza') || page.includes('finances')) {
        return {
            reply: 'En finanzas puedo ayudarte a revisar deuda, vencimientos, comprobantes y pagos pendientes. Parte por el periodo activo y luego baja al detalle de unidad.',
            navigate: context.role === 'admin' ? '/admin/finanzas' : '/resident/finances',
            action: 'OPEN_FINANCES',
        };
    }

    if (isGroceryQuestion(text) || text.includes('mercado') || text.includes('compra') || text.includes('abarrote') || page.includes('supermercado')) {
        if (context.role === 'admin') {
            return {
                reply: 'Como administrador no necesitas comprar ni armar un carro. En Gestion de Convivencia puedes supervisar compras comunitarias, su avance, proveedor y fecha de cierre.',
                navigate: '/admin/convivencia',
                action: 'OPEN_COLLECTIVE_PURCHASE_MANAGEMENT',
            };
        }

        return {
            reply: 'Para el supermercado: entra a Supermercado en tu menú, elige la tienda (Jumbo, Santa Isabel, Líder, Unimarc o aCuenta), busca productos con foto y precio y arma el carro. Si quieres, compara solo con las cadenas que elijas y después abre el carro en el sitio de esa tienda. Tottus está disponible para buscar y comparar, pero el carro se arma en su sitio. Irurzun no se ofrece. Si un producto falta en la comparación, el subtotal de esa tienda queda incompleto.',
            navigate: context.role === 'resident' ? '/resident/supermercado' : undefined,
            action: 'OPEN_SUPERMARKET',
        };
    }

    const closest = searchPlatformMap(message, context.role, 1, context.currentPage)[0];
    if (closest) {
        return {
            reply: `Esto es lo más cercano en la plataforma: ${describeScreen(closest, context.role)}\n\n[Abrir ${closest.title}](${closest.route})`,
            navigate: closest.route,
            action: 'OPEN_PLATFORM_GUIDE',
        };
    }

    return {
        reply: `Puedo orientarte en modo local, ${context.name || 'vecino/a'}: dime si tu tema es gastos, reservas, mantenimiento, supermercado, convivencia o visitas y te llevo al módulo correcto. El motor IA principal no está disponible ahora, así que respondo con reglas locales.`,
        action: 'LOCAL_FALLBACK',
    };
}

/** Lo que se necesita para registrar en qué quedó el turno, a medida que se sabe. */
interface TurnRecord {
    who?: Omit<OutcomeInput, 'outcome'>;
    signals: CocoTurnSignal[];
    failed: boolean;
    /** Presente cuando el chat pidió ver la respuesta mientras se escribe. */
    onLive?: (event: Exclude<CoCoStreamEvent, { type: 'done' }>) => void;
}

export async function POST(req: NextRequest) {
    // Sin esta cabecera (apps instaladas antiguas) la respuesta sigue llegando completa, en un solo JSON.
    if (!req.headers.get('accept')?.includes(STREAM_CONTENT_TYPE)) return answerTurn(req);

    const encoder = new TextEncoder();
    let open = true;
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            const send = (event: CoCoStreamEvent) => {
                if (open) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
            };
            const work = answerTurn(req, send)
                .then(async response => send({ type: 'done', status: response.status, body: await response.json() as CoCoApiResponse }))
                .catch(error => {
                    console.error('[CoCo] Falló la respuesta en vivo:', error);
                    send({ type: 'done', status: 500, body: { reply: 'Tuve un problema al procesar tu mensaje.' } });
                })
                .finally(() => { if (open) controller.close(); open = false; });
            // Si la persona cierra el chat, el turno igual termina y queda guardado.
            after(() => work);
        },
        cancel() { open = false; },
    });
    return new Response(stream, { headers: {
        'Content-Type': `${STREAM_CONTENT_TYPE}; charset=utf-8`,
        'Cache-Control': 'private, no-store, no-transform',
        'X-Accel-Buffering': 'no',
    } });
}

async function answerTurn(req: NextRequest, onLive?: TurnRecord['onLive']): Promise<NextResponse> {
    const turn: TurnRecord = { signals: [], failed: false, onLive };
    const response = await handleChat(req, turn);
    // Un pedido mal formado o sin permiso no es una consulta; quedarse sin cupo o un error, sí.
    if (!turn.who || (response.status >= 400 && response.status < 500 && response.status !== 429)) return response;
    // Despedirse no es una consulta.
    if (!turn.signals.length && isConversationClosing(turn.who.message)) return response;
    const body = await response.clone().json().catch(() => null) as CoCoApiResponse | null;
    if (!body) return response;
    const outcome = classifyTurn({
        signals: turn.signals,
        pending: Boolean(body.pendingActions?.length),
        failed: turn.failed || !response.ok || body.action === 'LOCAL_FALLBACK',
    });
    const outcomeId = await recordTurnOutcome({ ...turn.who, outcome });
    if (!outcomeId || outcome === 'waiting') return response;
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    return NextResponse.json({ ...body, outcomeId } satisfies CoCoApiResponse, { status: response.status, headers });
}

async function handleChat(req: NextRequest, turn: TurnRecord): Promise<NextResponse> {
    const limited = await enforceDistributedRateLimit(req, 'coco.chat', { limit: 90, windowMs: 60_000 });
    if (limited) return limited;

    // ── 1. Rate Limit ────────────────────────────────────────────────────────
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
        ?? req.headers.get('x-real-ip')
        ?? 'unknown';

    if (!(await checkDistributedRateLimitBySubject(`web:${ip}`, 'coco.chat.burst', { limit: 20, windowMs: 60_000 }))) {
        return NextResponse.json(
            { reply: 'Estoy recibiendo demasiados mensajes. Por favor espera un momento. 😊' },
            { status: 429 }
        );
    }

    // PDF leídos con visión en este turno: se borran al terminar, pase lo que pase.
    let visualCleanup: string[] = [];
    let visualOwner: { communityId: string; userId: string } | null = null;
    // El mensaje de la persona se guarda apenas llega (ver más abajo). Si el
    // turno falla después, esto deja en la conversación el aviso de error.
    let recordFailedTurn: ((reply: string) => Promise<void>) | null = null;
    const failWith = async (reply: string, init: ResponseInit, extra: Record<string, unknown> = {}) => {
        turn.failed = true;
        if (recordFailedTurn) await recordFailedTurn(reply).catch(() => undefined);
        return NextResponse.json({ reply, ...extra }, init);
    };
    try {
        const body = await req.json();

        // ── 2. Validar entrada ───────────────────────────────────────────────
        const message     = sanitize(body.message, 1000);
        const currentPage = sanitize(body.currentPage, 100);
        const resolutions = parseResolutions(body.resolutions);
        if (body.resolutions !== undefined && !resolutions) {
            return NextResponse.json(
                { reply: 'La resolucion enviada no es valida. Aprueba o rechaza cada accion pendiente.' },
                { status: 400 },
            );
        }
        // Adjuntos: varios por mensaje (`images`, `legalDocuments`) o, desde el
        // widget flotante y clientes antiguos, uno solo (`imageBase64`, `legalDocument`).
        const rawDocuments: unknown[] = Array.isArray(body.legalDocuments) ? body.legalDocuments
            : body.legalDocument !== undefined && body.legalDocument !== null ? [body.legalDocument] : [];
        const rawImages: unknown[] = Array.isArray(body.images) ? body.images
            : typeof body.imageBase64 === 'string' && body.imageBase64.trim() ? [body.imageBase64] : [];
        if (rawDocuments.length + rawImages.length > MAX_CHAT_ATTACHMENTS) {
            return NextResponse.json({ reply: `Puedes adjuntar hasta ${MAX_CHAT_ATTACHMENTS} archivos por mensaje.` }, { status: 400 });
        }
        const parsedDocuments = rawDocuments.map(parseLegalDocument);
        if (parsedDocuments.some(document => document === 'invalid') || (parsedDocuments.length && resolutions)) {
            return NextResponse.json({ reply: 'El documento adjunto no es válido para esta solicitud.' }, { status: 400 });
        }
        const legalDocuments = shareDocumentText(parsedDocuments as ParsedLegalDocument[]);
        const legalDocument = legalDocuments.length > 0;
        let images: CoCoImageAttachment[] = [];
        try {
            images = rawImages.map(parseImageAttachment).filter((image): image is CoCoImageAttachment => Boolean(image));
        } catch {
            return NextResponse.json(
                { reply: 'La imagen no tiene un formato válido. Usa JPG, PNG, GIF o WebP de hasta 5MB.' },
                { status: 400 }
            );
        }
        if (images.reduce((total, image) => total + image.data.length, 0) > MAX_CHAT_IMAGES_TOTAL_CHARS) {
            return NextResponse.json({ reply: 'Las imágenes pesan demasiado juntas. Envíalas en dos mensajes.' }, { status: 413 });
        }
        const imageAttachment: CoCoImageAttachment | null = images[0] ?? null;
        // Adjuntos que el navegador no pudo preparar o leer: van al modelo con su causa.
        const attachmentFailures = resolutions ? [] : parseAttachmentFailures(body.attachmentErrors, MAX_CHAT_ATTACHMENTS);
        const attachmentNames: string[] = Array.isArray(body.attachmentNames)
            ? (body.attachmentNames as unknown[]).slice(0, MAX_CHAT_ATTACHMENTS).map(name => sanitize(name, 120)).filter(Boolean)
            : [];
        // En el historial quedan el mensaje y los nombres de los adjuntos, nunca su contenido.
        const storedMessage = attachmentNames.length ? `${message}\n${attachmentSummary(attachmentNames)}`.trim() : message;

        if (!message && !resolutions && !legalDocument) {
            return NextResponse.json(
                { reply: 'Por favor envía un mensaje para que pueda ayudarte. 😊' },
                { status: 400 }
            );
        }

        const profile = await getWebChatProfile();
        if (!profile) {
            return NextResponse.json(
                { reply: 'Necesitas iniciar sesión para usar CoCo en la plataforma.' },
                { status: 401 }
            );
        }

        const userName = profile.name || profile.email || 'Usuario';
        const safeRole = profile.role;
        const userId = profile.id;
        const unitId = profile.unit_id || '';
        const communityId = profile.community_id || '';
        visualOwner = { communityId, userId };
        visualCleanup = legalDocuments.flatMap(document => document.visualPdfPath ? [document.visualPdfPath] : []);
        // Solo el tema del mensaje, para los datos agregados de la administración. Nunca el texto.
        if (message) void recordUsageSignal({ communityId, userId, role: safeRole, channel: 'web', message });
        const selectedThreadKey = threadKey(userId, body.threadId, communityId);
        if (!selectedThreadKey) return NextResponse.json({ reply: 'Conversación inválida.' }, { status: 400 });
        turn.who = { communityId, userId, role: safeRole, channel: 'web', threadKey: selectedThreadKey, message };
        const storedSession = await getSession(selectedThreadKey);
        if (body.threadId && body.threadId !== 'legacy' && storedSession?.user_context.community_id !== communityId) {
            return NextResponse.json({ reply: 'La conversación ya no está disponible. Abre una nueva.' }, { status: 404 });
        }
        const session = storedSession?.user_context.community_id === communityId ? storedSession : null;
        const { archived: archivedConversation, recent: recentConversation } = splitForModel(session?.conversation || [], 20);
        const pending = restorePendingActions(session);
        if (safeRole === 'admin' && communityId && !resolutions && !pending.length && !requestsReadOnly(message)
            && !rawImages.length && !rawDocuments.length && !attachmentNames.length && !attachmentFailures.length
            && isToolAllowedForRole('create_poll', safeRole)) {
            const input = pollProposal(message);
            if (input) {
                const name = 'create_poll';
                const toolUseId = 'poll_' + randomUUID();
                const { title, summary } = describePendingAction(name, input);
                const reply = 'Revisa las opciones y la hora de cierre. Confirma para publicar en tu comunidad sin enviar avisos.';
                await saveDeliveredTurn(selectedThreadKey, {
                    conversation: [
                        ...(session?.conversation || []),
                        { role: 'user', content: message },
                        { role: 'assistant', content: [
                            { type: 'text', text: reply },
                            { type: 'tool_use', id: toolUseId, name, input },
                        ] },
                    ],
                    user_context: session?.user_context || { user_id: userId, community_id: communityId, role: safeRole, name: userName, channel: 'web' },
                }, true);
                return NextResponse.json({ reply, pendingActions: [{ toolUseId, name, input, title, summary }] } satisfies CoCoApiResponse);
            }
        }
        const quickQuote = !resolutions && rawImages.length === 0 && rawDocuments.length === 0
            && !attachmentNames.length && !attachmentFailures.length && !pending.length
            && typeof body.message === 'string' && body.message.length <= 1000 && safeRole === 'resident'
            && isToolAllowedForRole('optimize_shopping_list', safeRole)
            ? parseQuickShoppingQuote(message)
            : null;

        // Una lista concreta no necesita el modelo para convertirse en una accion
        // real. Se conserva la misma confirmacion y ejecucion auditada de CoCo.
        if (!resolutions && !imageAttachment && !legalDocument && !attachmentFailures.length && !pending.length
            && isToolAllowedForRole('save_shopping_list', safeRole)
            // "Compara mi lista: arroz, pan" pide precios: lo resuelve el modelo con compare_shopping_list.
            && !quickQuote && !SHOPPING_COMPARE_INTENT.test(message) && !personalPriceQuery(message) && !requestsReadOnly(message)) {
            const shoppingList = shoppingListFromConversation(message, recentConversation);
            if (shoppingList) {
                const toolUseId = `shopping_${randomUUID()}`;
                const input = { body: shoppingList };
                const { title, summary } = describePendingAction('save_shopping_list', input);
                const reply = 'Preparé tu lista de compras. Revísala y confirma si quieres guardarla en Supermercado.';
                await saveDeliveredTurn(selectedThreadKey, {
                    conversation: [
                        ...(session?.conversation || []),
                        { role: 'user', content: message },
                        { role: 'assistant', content: [
                            { type: 'text', text: reply },
                            { type: 'tool_use', id: toolUseId, name: 'save_shopping_list', input },
                        ] },
                    ],
                    user_context: session?.user_context || { user_id: userId, community_id: communityId, role: safeRole, name: userName, channel: 'web' },
                }, true);
                return NextResponse.json({ reply, pendingActions: [{ toolUseId, name: 'save_shopping_list', input, title, summary }] } satisfies CoCoApiResponse);
            }
        }

        // ── 2b. Guardar el mensaje apenas llega ──────────────────────────────
        // Antes la conversación solo se guardaba al final del turno: si el modelo
        // fallaba, se agotaba el presupuesto o la función se cortaba leyendo un
        // PDF, la persona volvía y su mensaje no estaba. Con acciones pendientes
        // no se agrega nada (el historial debe seguir terminando en el tool_use).
        if (!resolutions && storedMessage && !pending.length) {
            const baseConversation = session?.conversation || [];
            const userTurn = { role: 'user' as const, content: storedMessage };
            const pendingContext: SessionData['user_context'] = {
                ...(session?.user_context || {}),
                user_id: userId, community_id: communityId, role: safeRole, name: userName, channel: 'web',
                title: session?.user_context.title && session.user_context.title !== 'Nueva conversación'
                    ? session.user_context.title
                    : message.slice(0, 56) || 'Nueva conversación',
            };
            await saveDeliveredTurn(selectedThreadKey, { conversation: [...baseConversation, userTurn], user_context: pendingContext }, false);
            recordFailedTurn = reply => saveDeliveredTurn(selectedThreadKey, {
                conversation: [...baseConversation, userTurn, { role: 'assistant', content: `⚠️ ${reply}` }],
                user_context: pendingContext,
            }, false);
            const canGuide = communityId && !rawImages.length && !rawDocuments.length
                && !attachmentNames.length && !attachmentFailures.length && !quickQuote;
            if (canGuide) {
                let guide = liderLabHelp(message, safeRole) ?? moduleHelp(message, safeRole);
                if (safeRole === 'resident' && communityId && guide?.navigate === '/expenses') {
                    const memberGuide = committeeGuideForMember(message);
                    if (memberGuide && await isActiveCommitteeMember(communityId, userId).catch(() => false)) guide = memberGuide;
                }
                if (guide && (!guide.navigate || getCoCoNavigationForRole(guide.navigate, safeRole))) {
                    await saveDeliveredTurn(selectedThreadKey, {
                        conversation: [...baseConversation, userTurn, { role: 'assistant', content: guide.reply }],
                        user_context: pendingContext,
                    }, false);
                    return NextResponse.json({ ...guide, autoNavigate: Boolean(guide.navigate) && isGoIntent(message) } satisfies CoCoApiResponse);
                }
            }
            if (safeRole === 'admin' && communityId && canGuide) {
                const { answerAdminQuery } = await import('@/lib/coco/adminRead');
                const reply = await answerAdminQuery(communityId, message);
                if (reply) {
                    await saveDeliveredTurn(selectedThreadKey, {
                        conversation: [...baseConversation, userTurn, { role: 'assistant', content: reply }],
                        user_context: pendingContext,
                    }, false);
                    return NextResponse.json({ reply } satisfies CoCoApiResponse);
                }
            }
        }

        if (!resolutions && storedMessage && safeRole === 'resident' && !pending.length
            && !imageAttachment && !legalDocument && !attachmentFailures.length && !attachmentNames.length
            && !quickQuote && isToolAllowedForRole('get_clinic_coverage', safeRole)) {
            const { parseClinicQuestion, clinicAnswer } = await import('@/lib/health/clinicLookup');
            const question = parseClinicQuestion(message);
            if (question) {
                let reply: string;
                try {
                    const { marketSnapshot } = await import('@/lib/health/marketSnapshot');
                    const { plans, period } = await marketSnapshot();
                    reply = clinicAnswer(plans, period, question);
                } catch {
                    reply = 'No pude verificar el catálogo de planes. La cobertura queda sin confirmar.';
                }
                await saveDeliveredTurn(selectedThreadKey, {
                    conversation: [...(session?.conversation || []), { role: 'user', content: storedMessage }, { role: 'assistant', content: reply }],
                    user_context: {
                        ...session?.user_context, user_id: userId, community_id: communityId, role: safeRole,
                        name: userName, channel: 'web',
                        title: session?.user_context.title && session.user_context.title !== 'Nueva conversación'
                            ? session.user_context.title : 'Consulta de planes de salud',
                    },
                }, false);
                return NextResponse.json({ reply }, { headers: { 'Cache-Control': 'private, no-store' } });
            }
        }

        // Solicitud explícita y de solo lectura: no invoca el agente ni sus
        // fallbacks, no acepta resoluciones y no modifica listas, carritos o pedidos.
        if (quickQuote) {
            const started = performance.now();
            const result = await quoteLatestSavedShoppingList(supabaseAdmin, userId, quickQuote);
            await saveDeliveredTurn(selectedThreadKey, {
                conversation: [...(session?.conversation || []), { role: 'user', content: storedMessage }, { role: 'assistant', content: result.reply }],
                user_context: {
                    ...session?.user_context,
                    user_id: userId, community_id: communityId, role: safeRole, name: userName, channel: 'web',
                    title: session?.user_context.title && session.user_context.title !== 'Nueva conversación'
                        ? session.user_context.title : 'Comparación de supermercado',
                },
            }, false);
            const timings = [
                ['coco_quick_quote', performance.now() - started], ['saved_list', result.listMs],
                ['catalog', result.catalogMs], ['optimizer', result.optimizerMs],
            ] as const;
            const headers = new Headers({
                'Cache-Control': 'private, no-store',
                'Server-Timing': timings.flatMap(([name, ms]) => ms === undefined ? [] : [name + ';dur=' + ms.toFixed(1)]).join(', '),
            });
            return NextResponse.json({ reply: result.reply } satisfies CoCoApiResponse, { headers });
        }

        // Cupo de CoCo antes del turno: al final se avisa si este turno cruzó el 50, 75 o 90 %.
        // Nunca retrasa la respuesta: si la base tarda, se responde sin el dato.
        const readAllowance = () => Promise.race([
            getPersonAllowance({ communityId, userId, role: safeRole }).catch(() => null),
            new Promise<null>(resolve => setTimeout(() => resolve(null), 800)),
        ]);
        const allowanceBefore = readAllowance();
        const withAllowance = async (text: string) => {
            const before = await allowanceBefore;
            const after = await readAllowance();
            const notice = allowanceNotice(before, after);
            return { reply: notice ? `${text}\n\n_${notice}_` : text, ...(after ? { allowance: after } : {}) };
        };
        if (resolutions && !process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY && !restorePendingActions(session).length) {
            return NextResponse.json(
                { reply: 'No pude confirmar la acción porque el motor principal no está disponible en este momento. Intenta de nuevo en unos segundos.' },
                { status: 503 }
            );
        }

        if (!process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY && !resolutions && !restorePendingActions(session).length) {
            if (imageAttachment || legalDocument) {
                return failWith('El análisis de imágenes de CoCo requiere un motor de IA activo. Puedes describirme la imagen y te ayudo por texto.', { status: 200 });
            }
            const fallbackContext = {
                name: userName, role: safeRole, currentPage, userId, communityId,
                recentConversation: recentConversation.flatMap(turn => typeof turn.content === 'string'
                    ? [{ id: '', role: turn.role, text: turn.content }] : []),
            };
            const fallback = await runCoCoFallback(message, fallbackContext);

            await saveDeliveredTurn(selectedThreadKey, {
                conversation: [...(session?.conversation || []), { role: 'user', content: storedMessage }, { role: 'assistant', content: fallback.reply }],
                user_context: session?.user_context || { user_id: userId, community_id: communityId, role: safeRole, name: userName, channel: 'web' },
            }, false);

            const fallbackNavigation = await resolveNavigation({
                message, navigate: fallback.navigate, role: safeRole, userId,
                contextTexts: [fallback.reply || '', ...recentAssistantTexts(session?.conversation || [])],
                conversation: session?.conversation || [],
            });
            return NextResponse.json({ ...fallback, ...fallbackNavigation }, { status: 200 });
        }

        // ── 3. Cargar sesión ─────────────────────────────────────────────────
        const agentSession = session ? { ...session, conversation: recentConversation } : null;

        // Una imagen adjunta por quien gestiona maestros (administración o el
        // propio maestro) queda disponible para save_provider_attachment. El
        // adjunto_id va en la sesión y como contexto de sistema, no en el
        // mensaje: el historial muestra solo lo que la persona escribió.
        let chatAttachment = currentChatAttachment(session?.user_context.chat_attachment);
        const attachmentActions = resolutions
            ? restorePendingActions(session).filter(action => ATTACHMENT_TOOLS.has(action.name))
            : [];
        const resolvesAttachment = attachmentActions.length > 0;
        // Rechazada: la sesión deja de ofrecerla aunque Storage no la haya borrado
        // (la limpieza del scheduler la quita después).
        const rejectedAttachment = attachmentActions.some(action => resolutions?.[action.toolUseId] === 'rejected');
        if (imageAttachment && !resolutions && isToolAllowedForRole('save_provider_attachment', safeRole) && await canAttachToProviders(userId, safeRole)) {
            chatAttachment = { ...await stashChatImage(userId, imageAttachment), at: new Date().toISOString() };
        }
        const taskContext = safeRole === 'admin' && communityId && !resolutions
            ? await (await import('@/lib/coco/adminRead')).maintenanceContext(communityId, message) : '';
        const remainingQuestion = taskContext && !attachmentNames.length && !rawImages.length && !rawDocuments.length
            && !pending.length && requestsReadOnly(message)
            ? (await import('@/lib/coco/adminRead')).splitMaintenanceQuestion(message) : null;
        const turnContext = [chatAttachment ? attachmentNote(chatAttachment).trim() : '',
            taskContext && !remainingQuestion ? 'Para mantención usa estas tareas, no solicitudes de servicio. ' + taskContext : '',
        ].filter(Boolean).join('\n') || undefined;

        // PDF escaneados que no se pudieron transcribir: el modelo los lee con
        // visión en este turno, hasta MAX_VISUAL_PDF_BYTES entre todos. Después
        // se borran: no quedaron guardados como documentos de la comunidad.
        const visualPaths = legalDocuments.flatMap(document => document.visualPdfPath && isOwnVisualPdfPath(communityId, userId, document.visualPdfPath) ? [document.visualPdfPath] : []);
        let visualBytes = 0;
        const turnDocuments: CoCoTurnDocument[] = [];
        for (const document of legalDocuments) {
            const { visualPdfPath, ...rest } = document;
            const pdf = visualPdfPath && visualPaths.includes(visualPdfPath) ? await loadVisualPdf(communityId, userId, visualPdfPath).catch(() => null) : null;
            const bytes = pdf ? Math.floor(pdf.length * 0.75) : 0;
            if (pdf && visualBytes + bytes <= MAX_VISUAL_PDF_BYTES) {
                visualBytes += bytes;
                turnDocuments.push({ ...rest, visualPdf: pdf });
            } else if (visualPdfPath) {
                turnDocuments.push({ ...rest, text: `${rest.text}\n[Las páginas escaneadas de este PDF no se pudieron leer en este mensaje${pdf ? ' porque, junto a los otros PDF, pasa del tamaño que puedo leer de una vez' : ''}. Pide a la persona que lo envíe solo, en otro mensaje.]`.trim() });
            } else {
                turnDocuments.push(rest);
            }
        }

        // ── 4. Llamar al agente ──────────────────────────────────────────────
        let agentResponse: Awaited<ReturnType<typeof askCoCo>>;

        try {
            agentResponse = await askCoCo(
                remainingQuestion ?? message,
                agentSession,
                {
                    user_id:     userId,
                    name:        userName,
                    role:        safeRole,
                    unit_id:     unitId,
                    community_id: communityId,
                    currentPage,
                    channel:     'web',
                },
                {
                    ...(images.length ? { images } : {}),
                    ...(turnDocuments.length ? { legalDocuments: turnDocuments } : {}),
                    ...(resolutions ? { resolutions } : {}),
                    ...(turnContext ? { turnContext } : {}),
                    ...(attachmentFailures.length ? { attachmentFailures } : {}),
                    storedMessage,
                    onSignal: signal => turn.signals.push(signal),
                    ...(turn.onLive ? { onLive: turn.onLive } : {}),
                }
            );
        } catch (agentError) {
            if (agentError instanceof CoCoPendingResolutionError) {
                return NextResponse.json({ reply: agentError.message }, { status: 409 });
            }
            if (isAiBudgetExceededError(agentError)) {
                return failWith(agentError.reason, { status: 429 }, { action: 'AI_BUDGET_EXCEEDED' });
            }

            console.error('[CoCo Anthropic Error]', agentError);
            if (resolutions) {
                return NextResponse.json({ reply: 'No pude confirmar la acción porque el motor de CoCo no está disponible. La acción sigue pendiente; inténtalo más tarde.' }, { status: 503 });
            }
            if (imageAttachment || legalDocument) {
                return failWith(
                    imageAttachment
                        ? 'No pude analizar la imagen con el motor principal en este momento. Descríbeme lo que aparece y te ayudo por texto.'
                        : 'No pude analizar el documento con el motor principal en este momento.',
                    { status: 200 },
                );
            }
            const fallbackContext = {
                name: userName, role: safeRole, currentPage, userId, communityId,
                recentConversation: recentConversation.flatMap(turn => typeof turn.content === 'string'
                    ? [{ id: '', role: turn.role, text: turn.content }] : []),
            };
            const fallback = await runCoCoFallback(message, fallbackContext);

            await saveDeliveredTurn(selectedThreadKey, {
                conversation: [...(session?.conversation || []), { role: 'user', content: storedMessage }, { role: 'assistant', content: fallback.reply }],
                user_context: session?.user_context || { user_id: userId, community_id: communityId, role: safeRole, name: userName, channel: 'web' },
            }, false);

            const fallbackNavigation = await resolveNavigation({
                message, navigate: fallback.navigate, role: safeRole, userId,
                contextTexts: [fallback.reply || '', ...recentAssistantTexts(session?.conversation || [])],
                conversation: session?.conversation || [],
            });
            return NextResponse.json({ ...fallback, ...fallbackNavigation }, { status: 200 });
        }

        if (remainingQuestion && !agentResponse.pendingActions?.length) {
            agentResponse.reply += '\n\n' + taskContext;
            const last = agentResponse.updatedHistory.at(-1);
            if (last?.role === 'assistant' && typeof last.content === 'string') last.content = agentResponse.reply;
        }
        const { reply, navigate, action, updatedHistory, pendingActions } = agentResponse;

        // Tras aprobar o rechazar save_provider_attachment, la sesión deja de
        // ofrecer la imagen solo si ya no está disponible (se usó, se rechazó y
        // borró). Si la acción falló antes de tomarla, sigue ahí para reintentar.
        if (resolvesAttachment && chatAttachment?.status === 'stored'
            && (rejectedAttachment || !await chatAttachmentAvailable(userId, chatAttachment.id))) {
            chatAttachment = undefined;
        }

        // ── 5. Guardar sesión actualizada ────────────────────────────────────
        // Un fallo de Supabase no esconde la respuesta ya generada. Sí impide
        // entregar una confirmación: esa acción solo existe si quedó en la sesión.
        await saveDeliveredTurn(selectedThreadKey, {
            conversation: [...archivedConversation, ...updatedHistory],
            user_context: {
                user_id:      userId,
                role:         safeRole,
                unit_id:      unitId,
                community_id: communityId,
                name:         userName,
                channel:      'web',
                title:        session?.user_context.title && session.user_context.title !== 'Nueva conversación'
                    ? session.user_context.title
                    : message.slice(0, 56) || 'Nueva conversación',
                // Lo que la persona decidió sobre la conversación sobrevive a cada mensaje.
                pinned:       session?.user_context.pinned,
                title_locked: session?.user_context.title_locked,
                chat_attachment: chatAttachment,
            },
        }, Boolean(pendingActions?.length));

        // CoCo propuso una accion que muta datos: no hay respuesta final todavia
        // (y por lo tanto tampoco un "caso" que registrar) hasta que el usuario
        // confirme o rechace desde el cliente.
        if (pendingActions && pendingActions.length > 0) {
            const waiting: CoCoApiResponse = {
                ...await withAllowance(reply || 'Antes de continuar, necesito tu confirmación:'),
                pendingActions: await withAttachmentPreviews(userId, pendingActions),
            };
            return NextResponse.json(waiting, { status: 200 });
        }

        // Un caso operativo solo se crea si el residente confirma create_claim
        // (herramienta que muta). No abrir casos al consultar gastos, parking, etc.
        if (communityId && isConversationClosing(message)) {
            void learnFromClosing({ communityId, role: safeRole, lines: linesFromConversation(updatedHistory) }).catch(error => {
                console.error('[coco] no se pudieron proponer recuerdos', error);
            });
        }

        // "Llévame ahí": si el modelo no escribió NAVEGAR, se deduce el destino
        // del mensaje o de lo último que dijo CoCo, y el chat navega solo.
        // Al aprobar una acción el pedido llega sin texto: la intención de ir
        // ("guárdala y llévame ahí") está en el último mensaje de la persona.
        const intentMessage = message || [...(session?.conversation || [])].reverse()
            .find(turn => turn.role === 'user' && typeof turn.content === 'string')?.content as string || '';
        const navigation = await resolveNavigation({
            message: intentMessage, navigate, role: safeRole, userId,
            contextTexts: [reply, ...recentAssistantTexts(session?.conversation || [])],
            conversation: [...(session?.conversation || []), ...updatedHistory],
        });
        const answer: CoCoApiResponse = {
            ...await withAllowance(reply),
            ...navigation,
            action,
        };
        return NextResponse.json(answer, { status: 200 });

    } catch (err) {
        if (isAiBudgetExceededError(err)) {
            return failWith(err.reason, { status: 429 }, { action: 'AI_BUDGET_EXCEEDED' });
        }

        console.error('[CoCo API Error]', err);
        const message = err instanceof Error ? err.message : '';

        if (message.includes('All Gemini configs failed')) {
            return failWith('El motor de IA está con alta demanda o modelos no disponibles. Ya dejé configurado el fallback con Gemini 2.5; vuelve a intentar en unos segundos y revisa que GEMINI_API_KEY esté activa.', { status: 200 });
        }

        if (message.includes('Missing GEMINI_API_KEY')) {
            return failWith('CoCo necesita OPENAI_API_KEY, ANTHROPIC_API_KEY o GEMINI_API_KEY configurada en Vercel para responder.', { status: 200 });
        }

        return failWith('Tuve un problema al procesar tu mensaje. Inténtalo de nuevo. 😊', { status: 500 });
    } finally {
        const owner = visualOwner;
        if (owner && visualCleanup.length) {
            await Promise.all(visualCleanup.map(path => discardVisualPdf(owner.communityId, owner.userId, path)));
        }
    }
}
