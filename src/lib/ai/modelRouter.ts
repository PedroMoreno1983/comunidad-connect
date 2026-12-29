/**
 * Qué modelo atiende cada tarea.
 *
 * Antes cada módulo tenía su propia constante MODEL y todas leían la misma
 * variable de entorno ANTHROPIC_MODEL, así que no se podía abaratar una tarea
 * simple sin abaratar también el agente que toca plata. Aquí la decisión vive
 * en un solo lugar y se toma por tarea.
 *
 * Tres niveles, según lo que cuesta equivocarse y no según lo que cuesta el
 * modelo:
 *   light    -> texto simple, sin herramientas. Un error lo ve la persona en
 *               pantalla y lo corrige. Aquí sí conviene el modelo barato.
 *   standard -> conversación con herramientas y lectura de datos reales.
 *   deep     -> escritura larga o planificación donde la calidad se nota.
 *
 * Lo que NO baja de nivel: todo lo que emite o modifica dinero. Un error de
 * prorrateo no lo ve nadie hasta que llega el cobro equivocado, y ahorrarse
 * centavos ahí es la peor compra posible. Ver [[community-billing-architecture]].
 */

export type AiTaskComplexity = 'light' | 'standard' | 'deep';

export type AiProvider = 'anthropic' | 'deepseek';

export interface AiTaskProfile {
    /** Nivel de exigencia de la tarea. */
    complexity: AiTaskComplexity;
    /** Usa tool calling en formato Anthropic: no puede salir de ese proveedor. */
    needsTools?: boolean;
    /** Modelo Anthropic propio de la tarea, si no es el de su nivel. */
    model?: string;
    /** Para qué sirve, en una línea. Se lee en el panel de consumo. */
    description: string;
}

/**
 * Las tareas con nombre del sistema. Agregar una tarea nueva obliga a decidir
 * su nivel aquí, que es exactamente lo que queremos: que la decisión sea
 * explícita y no el default de una variable de entorno global.
 */
export const AI_TASKS = {
    'coco.chat': {
        complexity: 'standard',
        needsTools: true,
        // Mismo precio que Sonnet 5. No acepta tool_choice forzado ni thinking
        // apagado: agent.ts ya no usa ninguno de los dos con Claude.
        model: 'claude-sonnet-5-6',
        description: 'Agente CoCo con herramientas del condominio',
    },
    'admin-onboarding.guide': {
        complexity: 'standard',
        needsTools: true,
        description: 'Guía del alta de una comunidad; obliga una herramienta, que Sonnet 5.6 no admite',
    },
    'coco.chat.fallback': {
        complexity: 'light',
        description: 'Respuesta de respaldo de CoCo, solo texto y sin herramientas',
    },
    'coco.whatsapp.guest': {
        complexity: 'light',
        needsTools: true,
        description: 'CoCo por WhatsApp con maestros y números sin registrar: perfil del maestro y verificación de residente',
    },
    'agent-center.planner': {
        complexity: 'standard',
        needsTools: true,
        description: 'Planificación de tareas del Agent Center',
    },
    'agent-center.mission-planner': {
        complexity: 'standard',
        needsTools: true,
        description: 'Orquestación de misiones del Agent Center',
    },
    'agent-center.agent-loop': {
        complexity: 'standard',
        needsTools: true,
        description: 'Ciclo agéntico del Agent Center: lecturas encadenadas y escrituras con confirmación',
    },
    'agent-center.research': {
        complexity: 'standard',
        needsTools: true,
        description: 'Investigación sobre datos de la comunidad',
    },
    'agent-center.committee-digest': {
        complexity: 'standard',
        description: 'Resumen semanal para el comité, redactado desde métricas agregadas (lo revisa el admin)',
    },
    'platform.activity-report': {
        complexity: 'light',
        description: 'Reporte de actividad de mañana y tarde: resume en pocas líneas lo importante desde cifras ya calculadas',
    },
    'assemblies.writer': {
        complexity: 'standard',
        description: 'Asambleas (Ley 21.442): prosa de la citación y del acta; las cifras las arma el código y el admin revisa',
    },
    'assemblies.writer.fallback': {
        complexity: 'light',
        description: 'Respaldo de la redacción de asambleas cuando Anthropic falla (DeepSeek si hay credencial)',
    },
    'marketing.reel': {
        complexity: 'deep',
        description: 'Redacción creativa de guiones de marketing',
    },
    'services.provider-document-check': {
        complexity: 'standard',
        description: 'Lectura de certificado de antecedentes y cédula de un maestro; si sale limpio queda aprobado; si no, lo revisa una persona',
    },
    'training.classroom': {
        complexity: 'standard',
        description: 'Tutora y compañeros de práctica del aula del equipo',
    },
} as const satisfies Record<string, AiTaskProfile>;

export type AiTaskName = keyof typeof AI_TASKS;

/**
 * Modelos por nivel. IDs exactos: no llevan sufijo de fecha.
 * Precios por millón de tokens al 2026-12-16, entrada/salida:
 *   deepseek-v4-flash  $0.14 / $0.28
 *   claude-haiku-5-5   $0.10 / $0.50   (Haiku 4.5 costaba $1 / $5: 10× más)
 *   claude-sonnet-5    $2.00 / $10.00  (Sonnet 5.6 cuesta lo mismo)
 *   claude-opus-5-5    $4.00 / $20.00  (Opus 5 costaba $5 / $25)
 */
const ANTHROPIC_BY_COMPLEXITY: Record<AiTaskComplexity, string> = {
    light: 'claude-haiku-5-5',
    standard: 'claude-sonnet-5',
    deep: 'claude-opus-5-5',
};

/**
 * Lo que cambia en la petición según el modelo, para los llamados cortos.
 *
 * Haiku 5.5 piensa por defecto (effort medium) y el pensamiento cuenta contra
 * max_tokens: con los topes de 500-700 de los llamados livianos, la respuesta
 * podía llegar vacía. Apagado sí lo acepta (hasta effort high). Haiku 4.5 y
 * Sonnet 5 no necesitan nada. Opus 5.5 y Sonnet 5.6 no dejan apagarlo: se
 * baja el esfuerzo.
 */
export function anthropicCallOptions(model: string): {
    thinking?: { type: 'disabled' };
    output_config?: { effort: 'low' };
} {
    if (/haiku-5/.test(model)) return { thinking: { type: 'disabled' } };
    if (/opus-5-5|sonnet-5-6/.test(model)) return { output_config: { effort: 'low' } };
    return {};
}

/** El modelo propio de la tarea o, si no tiene, el de su nivel. */
function anthropicDefaultFor(profile: AiTaskProfile): string {
    return profile.model ?? ANTHROPIC_BY_COMPLEXITY[profile.complexity];
}

const DEEPSEEK_LIGHT_MODEL = 'deepseek-v4-flash';

export interface ResolvedAiModel {
    provider: AiProvider;
    model: string;
    complexity: AiTaskComplexity;
    /** Por qué salió este modelo. Se registra junto al consumo. */
    reason: string;
}

/** Hay credencial de DeepSeek configurada. */
export function deepSeekIsAvailable(): boolean {
    return Boolean(process.env.DEEPSEEK_API_KEY);
}

/**
 * Override por tarea, para poder fijar un modelo sin tocar código:
 *   AI_MODEL_COCO_CHAT_FALLBACK=claude-haiku-4-5
 * El proveedor se deduce del nombre del modelo.
 */
function envOverrideFor(task: AiTaskName): string | null {
    const key = `AI_MODEL_${task.toUpperCase().replace(/[.-]/g, '_')}`;
    const value = process.env[key];
    return value && value.trim() ? value.trim() : null;
}

function providerForModel(model: string): AiProvider {
    return model.startsWith('deepseek') ? 'deepseek' : 'anthropic';
}

/**
 * Decide proveedor y modelo para una tarea.
 *
 * DeepSeek entra solo cuando se cumplen las tres condiciones: la tarea es
 * 'light', no usa herramientas, y hay credencial. Si falta cualquiera cae al
 * Anthropic del mismo nivel — nunca al de un nivel más caro, y nunca falla.
 * Esto importa porque el despliegue web y la variable de entorno no llegan
 * juntos: sin este fallback, publicar antes de configurar la clave dejaría a
 * CoCo sin respuesta de respaldo.
 */
export function resolveAiModel(task: AiTaskName): ResolvedAiModel {
    const profile = AI_TASKS[task];
    const complexity = profile.complexity;

    const override = envOverrideFor(task);
    if (override) {
        return {
            provider: providerForModel(override),
            model: override,
            complexity,
            reason: 'override por variable de entorno',
        };
    }

    if (complexity === 'light' && !('needsTools' in profile && profile.needsTools)) {
        if (deepSeekIsAvailable()) {
            return {
                provider: 'deepseek',
                model: DEEPSEEK_LIGHT_MODEL,
                complexity,
                reason: 'tarea simple sin herramientas',
            };
        }
        return {
            provider: 'anthropic',
            model: ANTHROPIC_BY_COMPLEXITY.light,
            complexity,
            reason: 'tarea simple, sin credencial de DeepSeek',
        };
    }

    return {
        provider: 'anthropic',
        model: anthropicDefaultFor(profile),
        complexity,
        reason: 'needsTools' in profile && profile.needsTools
            ? 'usa herramientas en formato Anthropic'
            : `nivel ${complexity}`,
    };
}

/** El modelo Anthropic de un nivel, para los llamados que no salen de Anthropic. */
export function anthropicModelFor(task: AiTaskName): string {
    const override = envOverrideFor(task);
    if (override && providerForModel(override) === 'anthropic') return override;
    return anthropicDefaultFor(AI_TASKS[task]);
}
