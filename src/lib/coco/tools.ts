/**
 * Herramientas de CoCo: definiciones, permisos por rol y ejecución.
 *
 * Desde el 21-11-2026 el código de cada dominio vive en src/lib/coco/tools/:
 * definitions/<dominio>.ts (lo que ve el modelo), executors/<dominio>.ts (lo que
 * hace), pendingActions.ts (la confirmación) y shared.ts (auxiliares). Los
 * permisos, el riesgo y el módulo de cada una están en ../toolPolicy.ts. Aquí
 * queda el punto de entrada. Herramienta nueva: ver CLAUDE.md.
 */
import { blockCoCoWrite } from './autonomyGate';
import { COMMUNITY_MODULES, disabledModulesOf, toolsBlockedByModules } from '@/lib/community/modules';
import { NEIGHBOR_MODE_BLOCKED_TOOLS } from '@/lib/neighborMode';
import { cocoToolsWhere } from './toolPolicy';
import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { NOT_HANDLED, UserContext, forbidden } from './tools/shared';
import { OPERATIONS_TOOL_DEFINITIONS } from './tools/definitions/operations';
import { FINANCE_TOOL_DEFINITIONS } from './tools/definitions/finance';
import { RENTALS_TOOL_DEFINITIONS } from './tools/definitions/rentals';
import { COMMUNITY_TOOL_DEFINITIONS } from './tools/definitions/community';
import { PROVIDERS_TOOL_DEFINITIONS } from './tools/definitions/providers';
import { SUPERMARKET_TOOL_DEFINITIONS } from './tools/definitions/supermarket';
import { ASSISTANT_TOOL_DEFINITIONS } from './tools/definitions/assistant';
import { executeOperationsTool } from './tools/executors/operations';
import { executeFinanceTool } from './tools/executors/finance';
import { executeRentalsTool } from './tools/executors/rentals';
import { executeCommunityTool } from './tools/executors/community';
import { executeProvidersTool } from './tools/executors/providers';
import { executeSupermarketTool } from './tools/executors/supermarket';
import { executeAssistantTool } from './tools/executors/assistant';

export { describePendingAction } from './tools/pendingActions';

const TOOL_EXECUTORS = [executeOperationsTool, executeFinanceTool, executeRentalsTool, executeCommunityTool, executeProvidersTool, executeSupermarketTool, executeAssistantTool];

const MODULE_TOOLS = new Set<string>(Object.values(COMMUNITY_MODULES).flatMap(module => [...module.tools]));

// ── Definiciones de herramientas para Anthropic ──────────────────────────────

export const TOOL_DEFINITIONS = [
    ...OPERATIONS_TOOL_DEFINITIONS,
    ...FINANCE_TOOL_DEFINITIONS,
    ...RENTALS_TOOL_DEFINITIONS,
    ...COMMUNITY_TOOL_DEFINITIONS,
    ...PROVIDERS_TOOL_DEFINITIONS,
    ...SUPERMARKET_TOOL_DEFINITIONS,
    ...ASSISTANT_TOOL_DEFINITIONS,
] as const;

// ── Política por herramienta ─────────────────────────────────────────────────
// Escritura, roles, riesgo, modo vecino y módulo viven en toolPolicy.ts, una
// línea por herramienta. Estos sets se calculan desde ahí.

// Las que mutan datos reales SIEMPRE pasan por confirmación explícita del
// usuario antes de ejecutarse (ver askCoCo en agent.ts). El resto se ejecuta de inmediato.
export const MUTATING_TOOLS = cocoToolsWhere(policy => policy.writes);

const RESIDENT_TOOLS = cocoToolsWhere(policy => policy.roles === 'resident');
const CONCIERGE_TOOLS = cocoToolsWhere(policy => policy.roles !== 'admin');
const ADMIN_TOOLS = cocoToolsWhere(() => true);
const SYSTEM_TOOLS = cocoToolsWhere(policy => policy.system);
const RESIDENT_ONLY_TOOLS = cocoToolsWhere(policy => policy.residentOnly);
const NOT_FOR_CONCIERGE_TOOLS = cocoToolsWhere(policy => policy.notForConcierge);

/** Herramientas que se le ofrecen al modelo según rol y canal. */
export function isToolOfferedFor(name: string, role?: string, channel?: string) {
    // save_provider_attachment necesita la imagen guardada aparte, y eso solo pasa en el chat web.
    if ((name === 'save_provider_attachment' || name === 'set_community_cover_photo') && channel === 'whatsapp') return false;
    return isToolAllowedForRole(name, role);
}

export function isToolAllowedForRole(name: string, role?: string) {
    if (role === 'system') return SYSTEM_TOOLS.has(name);
    if (role === 'admin') return ADMIN_TOOLS.has(name) && !RESIDENT_ONLY_TOOLS.has(name);
    if (role === 'concierge') return CONCIERGE_TOOLS.has(name) && !RESIDENT_ONLY_TOOLS.has(name) && !NOT_FOR_CONCIERGE_TOOLS.has(name);
    return RESIDENT_TOOLS.has(name);
}

export async function executeTool(
    name: string,
    input: Record<string, string>,
    userCtx: UserContext
): Promise<unknown> {
    try {
        if (!isToolAllowedForRole(name, userCtx.role)) return forbidden();
        if (MODULE_TOOLS.has(name) && userCtx.community_id) {
            const { data: community } = await supabaseAdmin.from('communities').select('disabled_modules').eq('id', userCtx.community_id).maybeSingle();
            if (toolsBlockedByModules(disabledModulesOf(community?.disabled_modules)).has(name)) {
                return forbidden('Ese módulo no está activo en esta comunidad.');
            }
        }
        if (NEIGHBOR_MODE_BLOCKED_TOOLS.has(name) && userCtx.community_id) {
            const [{ data: community }, { data: profile }] = await Promise.all([
                supabaseAdmin.from('communities').select('managed').eq('id', userCtx.community_id).maybeSingle(),
                userCtx.user_id ? supabaseAdmin.from('profiles').select('residence_verified').eq('id', userCtx.user_id).maybeSingle() : Promise.resolve({ data: null }),
            ]);
            if (community?.managed === false) return forbidden('Eso se activa cuando la administración del edificio se suma a Convive.');
            if (profile?.residence_verified === false) return forbidden('Eso se activa cuando la administración confirme que vives en el edificio.');
        }
        if (MUTATING_TOOLS.has(name)) {
            const blocked = await blockCoCoWrite(userCtx);
            if (blocked) return blocked;
        }
        // Cada dominio despacha sus herramientas (src/lib/coco/tools/executors/).
        for (const run of TOOL_EXECUTORS) {
            const result = await run(name, input, userCtx);
            if (result !== NOT_HANDLED) return result;
        }
        return { error: `Herramienta desconocida: ${name}` };
    } catch (err) {
        console.error(`[CoCo Tool Error] ${name}:`, err);
        return { error: `Error ejecutando herramienta ${name}` };
    }
}
