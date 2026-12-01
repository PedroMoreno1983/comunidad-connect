/**
 * Destinos y permisos por rol. Lo usa el proxy (sin doble salto a /home)
 * y el login para no reutilizar un `next` que el rol nuevo no puede ver.
 */

export type AppRole = "admin" | "resident" | "concierge";

export function normalizeAppRole(role: string | null | undefined): AppRole {
    if (role === "admin" || role === "concierge") return role;
    return "resident";
}

/** Pantallas de una cuenta personal (sin comunidad): las que no dependen de un edificio. */
const PERSONAL_EXACT_PATHS = ["/home", "/resident/servicios", "/profile", "/privacy-center", "/chat"];
// Supermercado y comparador; Maestros de la red de Convive (ver y contactar).
const PERSONAL_PATH_PREFIXES = ["/resident/supermercado", "/resident/salud", "/services"];

export function isPersonalDashboardPath(pathname: string): boolean {
    if (PERSONAL_EXACT_PATHS.includes(pathname)) return true;
    // Pedir un servicio y el panel del maestro necesitan comunidad.
    if (pathname.startsWith("/services/my-requests") || pathname.startsWith("/services/provider-dashboard") || pathname.startsWith("/services/register")) return false;
    return PERSONAL_PATH_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Quien entra sin comunidad primero elige: vincular su edificio o seguir con
 * cuenta personal. El registro personal por correo y el botón «Seguir sin
 * comunidad» de /bienvenida dejan `personal_signup` en app_metadata.
 */
export function choseWithoutCommunity(appMetadata: unknown): boolean {
    return Boolean(appMetadata && typeof appMetadata === "object" && (appMetadata as Record<string, unknown>).personal_signup === true);
}

export function homePathForRole(role: string | null | undefined): string {
    const normalized = normalizeAppRole(role);
    if (normalized === "admin") return "/chat";
    if (normalized === "concierge") return "/concierge";
    return "/home";
}

export function isDashboardPathAllowedForRole(pathname: string, role: string | null | undefined): boolean {
    const normalized = normalizeAppRole(role);

    if (pathname.startsWith("/comunicaciones") && normalized === "resident") return false;
    if (pathname.startsWith("/feed") && normalized !== "resident") return false;

    if (pathname.startsWith("/agent-center")) return normalized === "admin";
    if (pathname.startsWith("/convivencia")) return normalized === "resident";
    if (pathname.startsWith("/resident/supermercado")) return normalized === "resident";
    if (
        pathname.startsWith("/marketplace")
        || pathname.startsWith("/embarcaciones")
        || pathname.startsWith("/services")
        || pathname.startsWith("/votaciones")
        || pathname.startsWith("/expenses")
    ) {
        return normalized === "admin" || normalized === "resident";
    }
    if (pathname.startsWith("/comunicaciones")) return normalized === "admin" || normalized === "concierge";
    if (pathname.startsWith("/staff")) return normalized === "admin" || normalized === "concierge";
    if (pathname.startsWith("/admin")) return normalized === "admin";
    if (pathname.startsWith("/concierge")) return normalized === "concierge" || normalized === "admin";
    if (pathname.startsWith("/resident")) return normalized === "resident" || normalized === "admin";
    return true;
}

export function postLoginPath(requestedNext: string | null | undefined, role: string | null | undefined): string {
    const home = homePathForRole(role);
    if (!requestedNext || requestedNext === "/home" || requestedNext === "/login") return home;
    if (!requestedNext.startsWith("/") || requestedNext.startsWith("//")) return home;
    const pathname = requestedNext.split("?")[0] || requestedNext;
    if (isDashboardPathAllowedForRole(pathname, role)) return requestedNext;
    // Si el "next" era de otro rol (cambio de cuenta), ir al home limpio
    // sin marcar acceso denegado: no es un intento fallido, es un destino inválido.
    return home;
}

export const ACCESS_DENIED_QUERY = "acceso";
export const ACCESS_DENIED_VALUE = "denegado";
