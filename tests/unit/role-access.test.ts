import { describe, expect, it } from "vitest";
import { choseWithoutCommunity, homePathForRole, isDashboardPathAllowedForRole, isPersonalDashboardPath, postLoginPath } from "@/lib/roleAccess";

describe("roleAccess", () => {
    it.each([
        ["/agent-center", [true, false, false]],
        ["/staff/training", [true, false, true]],
        ["/convivencia", [false, true, false]],
        ["/resident/supermercado", [false, true, false]],
    ] as const)("enforces the profile matrix for %s", (pathname, expected) => {
        ["admin", "resident", "concierge"].forEach((role, index) => {
            expect(isDashboardPathAllowedForRole(pathname, role)).toBe(expected[index]);
        });
    });
    it("sends each role to its own home without bouncing through /home", () => {
        expect(homePathForRole("admin")).toBe("/chat");
        expect(homePathForRole("concierge")).toBe("/concierge");
        expect(homePathForRole("resident")).toBe("/home");
    });

    it("limits accounts without a community to home, personal tools, CoCo, Maestros and profile", () => {
        for (const path of [
            "/home", "/resident/servicios", "/resident/supermercado", "/resident/supermercado/comparador", "/profile", "/privacy-center",
            "/chat", "/resident/salud", "/services", "/services/gasfiteria", "/services/provider/abc",
        ]) {
            expect(isPersonalDashboardPath(path)).toBe(true);
        }
        for (const path of [
            "/expenses", "/resident/consumo", "/resident/services-other", "/admin", "/agent-center", "/marketplace", "/estacionamientos",
            // Pedir un servicio y el panel del maestro necesitan comunidad.
            "/services/my-requests", "/services/register", "/services/provider-dashboard",
            "/resident/supermercadox", "/servicesx",
        ]) {
            expect(isPersonalDashboardPath(path)).toBe(false);
        }
    });

    it("only treats the account as personal once the person chose to continue without a community", () => {
        expect(choseWithoutCommunity({ personal_signup: true })).toBe(true);
        // Entró con Google y aún no eligió: va a /bienvenida.
        expect(choseWithoutCommunity({ provider: "google" })).toBe(false);
        expect(choseWithoutCommunity(null)).toBe(false);
        expect(choseWithoutCommunity({ personal_signup: "true" })).toBe(false);
    });

    it("blocks concierge from resident finance routes", () => {
        expect(isDashboardPathAllowedForRole("/expenses", "concierge")).toBe(false);
        expect(isDashboardPathAllowedForRole("/admin/finanzas", "concierge")).toBe(false);
        expect(isDashboardPathAllowedForRole("/concierge", "concierge")).toBe(true);
    });

    // Un next= de otro rol es un destino inválido (típico al cambiar de cuenta),
    // no un intento fallido: se va al home del rol sin marcar acceso denegado.
    it("replaces a forbidden next= with the clean role home", () => {
        expect(postLoginPath("/admin/finanzas", "resident")).toBe("/home");
        expect(postLoginPath("/expenses", "concierge")).toBe("/concierge");
        expect(postLoginPath("/expenses", "resident")).toBe("/expenses");
        expect(postLoginPath("/home", "admin")).toBe("/chat");
    });
});
