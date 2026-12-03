import { cocoToolsWhere, type CoCoToolModule } from '@/lib/coco/toolPolicy';

/** Herramientas de CoCo que se apagan con el módulo (campo `module` en toolPolicy.ts). */
function cocoToolsInModule(module: CoCoToolModule): readonly string[] {
    return [...cocoToolsWhere(policy => policy.module === module)];
}

/**
 * Módulos que una comunidad puede apagar (communities.disabled_modules).
 * Pensados para edificios: en un condominio de casas como Bahía Las Palmas
 * (Rapel), cada casa tiene su estacionamiento y su bodega, y el agua no se
 * reparte por medidor. Apagar un módulo lo saca del menú y de CoCo.
 */
export const COMMUNITY_MODULES = {
    parking: {
        label: 'Estacionamientos y bodegas',
        paths: ['/estacionamientos'],
        tools: cocoToolsInModule('parking'),
    },
    water: {
        label: 'Control hídrico',
        paths: ['/resident/consumo', '/admin/consumo'],
        tools: cocoToolsInModule('water'),
    },
} as const;

export type CommunityModule = keyof typeof COMMUNITY_MODULES;

export function isCommunityModule(value: unknown): value is CommunityModule {
    return typeof value === 'string' && value in COMMUNITY_MODULES;
}

/** Módulos apagados, a partir de la columna (ignora valores desconocidos). */
export function disabledModulesOf(value: unknown): CommunityModule[] {
    return Array.isArray(value) ? value.filter(isCommunityModule) : [];
}

/** Herramientas de CoCo que no se ofrecen porque su módulo está apagado. */
export function toolsBlockedByModules(disabled: readonly CommunityModule[]): Set<string> {
    return new Set(disabled.flatMap(module => [...COMMUNITY_MODULES[module].tools]));
}

/** El módulo apagado al que pertenece una ruta, si hay uno. */
export function disabledModuleForPath(pathname: string, disabled: readonly CommunityModule[]): CommunityModule | null {
    return disabled.find(module => COMMUNITY_MODULES[module].paths.some(path => pathname === path || pathname.startsWith(`${path}/`) || pathname.startsWith(`${path}?`))) ?? null;
}

/**
 * Módulos opcionales que una comunidad enciende (communities.extra_modules).
 * lake: embarcaciones y avisos de temporada para comunidades junto a un lago.
 */
export const EXTRA_MODULES = {
    lake: { label: 'Vida junto al lago' },
} as const;

export type ExtraModule = keyof typeof EXTRA_MODULES;

export function extraModulesOf(value: unknown): ExtraModule[] {
    return Array.isArray(value) ? value.filter((item): item is ExtraModule => typeof item === 'string' && item in EXTRA_MODULES) : [];
}

/**
 * Plantillas de avisos de temporada para CoCo en una comunidad junto al lago.
 * Van como contexto: CoCo las adapta y las programa con schedule_community_notice.
 */
export const LAKE_SEASON_NOTICES = [
    'Crecida del lago: "El lago está subiendo. Revisen amarras en el muelle y suban kayaks y botes chicos de la playa hasta nuevo aviso."',
    'Corte de camino: "El camino de acceso estará cortado [día] entre [hora] y [hora] por [motivo]. Planifiquen sus salidas."',
    'Temporada alta: "Comienza la temporada alta: reserven muelle, rampa y quincho con anticipación y respeten los horarios de ruido."',
    'Restricción de quemas: "Rige la prohibición de quemas y fuego al aire libre. El quincho solo con parrilla a gas o carbón controlado."',
];
