import { DEFAULT_COMMUNITY_ID } from "./agent-center/domain";
import type { User } from "./types";

export function isDemoAdmin(user: Pick<User, "role" | "communityId" | "communityName"> | null | undefined) {
    return user?.role === "admin" && user.communityId === DEFAULT_COMMUNITY_ID
        && user.communityName === "Condominio Demo Principal";
}

export const demoSections = [
    ["/admin/finanzas/cobranza", "Cartola"],
    ["/admin/finanzas/rendicion", "Rendición"],
    ["/chat", "CoCo"],
    ["/votaciones", "Votaciones"],
    ["/admin/asambleas", "Asamblea"],
    ["/admin/mantenimiento", "Mantención"],
    ["/admin/finanzas/convenios", "Convenio"],
] as const;

// Fixtures only. No profile IDs, recipients, scheduled tasks or database writes.
export const demoConsultations = [
    { title: "¿Qué sector necesita mejor iluminación?", date: "17 dic 2026", results: [["Acceso peatonal", 2], ["Estacionamientos", 1]] },
    { title: "Horario de limpieza de los pasillos", date: "9 dic 2026", results: [["Antes de las 9", 1], ["Después de las 10", 2]] },
    { title: "Prioridad para el jardín común", date: "28 nov 2026", results: [["Riego por goteo", 2], ["Renovar bancas", 1], ["Abstención", 0]] },
] as const;
