/**
 * Qué herramientas ve Claude de entrada y cuáles busca cuando las necesita (29-12-2026).
 *
 * Las ~150 definiciones pesaban cerca de 35 mil tokens en cada mensaje, y casi
 * ninguna conversación usa más de tres. Ahora van completas solo las frecuentes;
 * el resto viaja con `defer_loading` y no ocupa contexto hasta que el modelo la
 * busca con tool_search_tool_regex (la búsqueda ocurre dentro de la misma
 * llamada: no gasta una ronda del ciclo). La lista de nombres diferidos va en
 * las instrucciones, para que sepa qué existe sin adivinar.
 *
 * Esto NO es un control de permisos: el rol, el modo vecino, la confirmación y
 * el freno de autonomía se validan igual que antes, al ofrecer y al ejecutar.
 */
import type Anthropic from '@anthropic-ai/sdk';

type ToolDefinition = { name: string; description: string; input_schema: Record<string, unknown> };

/** Siempre cargadas: lo que más se pide en cada rol. Agregar una aquí la paga cada mensaje. */
export const CORE_TOOLS: ReadonlySet<string> = new Set([
    'get_payment_status', 'list_my_claims', 'list_amenities', 'check_availability', 'get_pending_packages', 'list_active_polls',
    'list_services', 'get_platform_guide', 'search_community_documents', 'list_community_agenda', 'remember_preference',
    'create_reservation', 'create_claim', 'register_visitor', 'create_reminder',
    'get_defaulters_list', 'get_monthly_finance_report',
]);

/** Con menos que esto por diferir, buscar cuesta más que cargarlas todas. */
export const MIN_DEFERRED_TOOLS = 10;

const TOOL_SEARCH = { type: 'tool_search_tool_regex_20251119', name: 'tool_search_tool_regex' } as const;

export interface LoadedTools {
    tools: Anthropic.Messages.ToolUnion[];
    /** Texto para las instrucciones; vacío si no hay herramientas diferidas. */
    index: string;
    /** Nombres que un resultado de búsqueda guardado puede seguir citando. */
    searchable: ReadonlySet<string>;
}

export function loadTools(offered: readonly ToolDefinition[]): LoadedTools {
    const deferred = offered.filter(tool => !CORE_TOOLS.has(tool.name));
    if (deferred.length < MIN_DEFERRED_TOOLS) {
        return { tools: offered as unknown as Anthropic.Messages.ToolUnion[], index: '', searchable: new Set() };
    }
    return {
        tools: [
            TOOL_SEARCH,
            ...offered.filter(tool => CORE_TOOLS.has(tool.name)),
            ...deferred.map(tool => ({ ...tool, defer_loading: true })),
        ] as unknown as Anthropic.Messages.ToolUnion[],
        index: `## Herramientas que se cargan al buscarlas
Además de las que ya ves, tienes las de esta lista. Para usar una, búscala primero por su nombre exacto con tool_search_tool_regex (varias a la vez: "nombre_uno|nombre_dos") y después llámala. Cuando estas instrucciones mencionen una herramienta que no ves cargada, está aquí. Nunca digas que no puedes hacer algo sin revisar esta lista. No le cuentes a la persona que estás buscando herramientas.
${deferred.map(tool => tool.name).join(', ')}`,
        searchable: new Set(offered.map(tool => tool.name)),
    };
}

type Block = { type?: string; content?: unknown; [key: string]: unknown };

/**
 * Las búsquedas guardadas de turnos anteriores citan herramientas. Si alguna ya
 * no se ofrece en este turno (otro rol, un módulo apagado, "solo lectura"), la
 * API rechaza la conversación entera: se quita la cita, o la búsqueda completa
 * si este turno no lleva buscador.
 */
export function withKnownReferences(history: Anthropic.MessageParam[], searchable: ReadonlySet<string>): Anthropic.MessageParam[] {
    return history.map(message => {
        if (message.role !== 'assistant' || !Array.isArray(message.content)) return message;
        const blocks = message.content as unknown as Block[];
        if (!blocks.some(block => block.type === 'server_tool_use' || block.type === 'tool_search_tool_result')) return message;
        const content = blocks.flatMap((block): Block[] => {
            if (block.type !== 'server_tool_use' && block.type !== 'tool_search_tool_result') return [block];
            if (!searchable.size) return [];
            const result = block.content as { tool_references?: Array<{ tool_name?: string }> } | undefined;
            if (block.type === 'server_tool_use' || !Array.isArray(result?.tool_references)) return [block];
            return [{ ...block, content: { ...result, tool_references: result.tool_references.filter(item => searchable.has(item.tool_name ?? '')) } }];
        });
        return { ...message, content: content as unknown as Anthropic.ContentBlockParam[] };
    });
}
