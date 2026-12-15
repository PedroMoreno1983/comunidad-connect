/**
 * Destinos y permisos por rol. Lo usa el proxy (sin doble salto a /home)
 * y el login para no reutilizar un `next` que el rol nuevo no puede ver.
 */

export type AppRole = "admin" | "resident" | "concierge";

export function normalizeAppRole(role: string | null | undefined): AppRole {
    if (role === "admin" || role === "concierge") return role;
    return "resident";
}

export function isPersonalDashboardPath(pathname: string): boolean {
    if (/^\/services\/provider\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pathname)) return true;
    return [
        "/home", "/resident/servicios", "/resident/salud", "/resident/ahorro", "/resident/supermercado",
        "/resident/supermercado/comparador", "/services", "/services/my-requests/personal", "/profile", "/privacy-center",
    ].includes(pathname);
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
    if (pathname === "/resident/salud" || pathname === "/resident/ahorro") return normalized === "resident";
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
