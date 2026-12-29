import { findScreen, isScreenVisibleFor, PLATFORM_SCREENS } from "./platformMap";
import { isDashboardPathAllowedForRole } from "../roleAccess";

// Whitelist for CoCo's NAVEGAR:/ruta directive. The model's raw text output
// is regex-extracted with no validation in agent.ts (`NAVEGAR:(\/[a-zA-Z0-9/_-]+)`),
// so anything that eventually calls router.push() on it must check it against
// a known set of in-app routes first -- otherwise a prompt-injection payload
// surfaced through tool-result content (a marketplace listing, a vendor bio)
// could steer an unvalidated NAVEGAR: value straight into router.push().
const COCO_NAV_LABELS: Record<string, string> = {
    "/home": "Inicio",
    "/comunicaciones": "Comunidad",
    "/convivencia": "Convivencia",
    "/admin/convivencia": "Gestion de Convivencia",
    "/directorio": "Directorio",
    "/profile": "Mi Perfil",
    "/amenities": "Espacios Comunes",
    "/marketplace": "Marketplace",
    "/resident/supermercado": "Supermercado",
    "/services": "Servicios",
    "/services/my-requests": "Mis Solicitudes",
    "/resident/cases": "Mis Casos CoCo",
    "/resident/invitations": "Mis Invitaciones",
    "/votaciones": "Votaciones",
    "/votaciones/asambleas": "Asambleas",
    "/resident/finances": "Mis Gastos",
    "/resident/consumo": "Mi Consumo de Agua",
    "/resident/servicios": "Cuentas",
    "/resident/salud": "Mi plan de salud",
    "/embarcaciones": "Embarcaciones",
    "/concierge/visitors": "Registro de Visitas",
    "/concierge/packages": "Encomiendas",
    "/staff/training": "Aula Virtual IA",
    "/admin/finanzas": "Finanzas",
    "/admin/finanzas/egresos": "Egresos y emisión del gasto común",
    "/admin/finanzas/cobranza": "Cobranza y pagos",
    "/admin/finanzas/rendicion": "Rendición de cuentas y fondo de reserva",
    "/admin/finanzas/presupuesto": "Presupuesto anual",
    "/admin/finanzas/conciliacion": "Conciliación bancaria",
    "/admin/finanzas/convenios": "Convenios de pago",
    "/admin/finanzas/remuneraciones": "Remuneraciones",
    "/admin/finanzas/contabilidad": "Libro diario",
    "/admin/finanzas/certificado": "Certificado de deuda",
    "/admin/units": "Unidades",
    "/admin/consumo": "Control Hídrico",
    "/admin/mantenimiento": "Mantenimiento",
    "/admin/votaciones": "Gestión de Votos",
    "/admin/asambleas": "Asambleas (Ley 21.442)",
    "/admin/users": "Usuarios",
    "/admin/onboarding": "Carga Masiva",
    // "/admin/training": Generador de Cursos oculto temporalmente (2026-07); fuera del nav de CoCo.
    // Legacy aliases kept for backwards compatibility with existing chat history.
    "/social": "Muro Social",
    "/chat": "Preguntar a CoCo",
    "/expenses": "Mis Gastos",
    "/feed": "Avisos Oficiales",
};

// Las pantallas estáticas del mapa de la plataforma también son destinos
// válidos (con su título); las etiquetas históricas de arriba tienen prioridad.
export const COCO_NAV_MAP: Record<string, string> = {
    ...Object.fromEntries(
        PLATFORM_SCREENS
            .filter(screen => !screen.route.includes("[") && !screen.roles.every(role => role === "public"))
            .map(screen => [screen.route, screen.title]),
    ),
    ...COCO_NAV_LABELS,
};

const COCO_HIDDEN_NAV_ROUTES = new Set(["/showcase", "/marketing/reels"]);

// Única ruta con parámetros permitida: el supermercado con una lista cargada.
// El patrón es estricto (id uuid y nombre de tienda) porque el destino puede
// venir de texto del modelo.
const SUPERMARKET_LIST_QUERY = /^list=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(&store=[A-Za-z][A-Za-z+%0-9]{1,30})?$/i;

/** Perfil de un proveedor por su ID: única ruta dinámica permitida, y solo con un UUID exacto. */
const PROVIDER_PROFILE_PATH = /^\/services\/provider\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getSafeCoCoNavigation(target?: string): string | undefined {
    if (!target) return undefined;
    if (PROVIDER_PROFILE_PATH.test(target)) return target;
    if (target.indexOf('?') !== target.lastIndexOf('?')) return undefined;
    const [path, query] = target.split('?', 2);
    if (query !== undefined) {
        if (path !== '/resident/supermercado') return undefined;
        const [base, only, ...extra] = query.split('&only=');
        if (!SUPERMARKET_LIST_QUERY.test(base) || extra.length) return undefined;
        if (only !== undefined) {
            if (!base.includes('&store=') || !only || only.length > 12000 || /[&#?]/.test(only)) return undefined;
            try {
                const terms = decodeURIComponent(only.replace(/\+/g, ' ')).split('|');
                if (terms.length > 200 || terms.some(t => !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'%-]{0,119}$/u.test(t))) return undefined;
            } catch { return undefined; }
        }
        return target;
    }
    return Object.hasOwn(COCO_NAV_MAP, target) && !COCO_HIDDEN_NAV_ROUTES.has(target) ? target : undefined;
}

/** A whitelisted route can still be unavailable to the current role. */
export function getCoCoNavigationForRole(target: string | undefined, role: string | null | undefined): string | undefined {
    const safe = getSafeCoCoNavigation(target);
    if (!safe || !role || !isDashboardPathAllowedForRole(safe.split("?")[0], role)) return;
    const screen = findScreen(safe);
    if (!screen || !isScreenVisibleFor(screen, role)) return;
    if (screen.roles.every(r => r === 'committee') && role !== 'committee') return;
    return safe;
}
