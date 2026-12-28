import { describe, expect, it } from "vitest";
import { isDemoAdmin, demoConsultations } from "@/lib/commercialDemo";
import { DEFAULT_COMMUNITY_ID } from "@/lib/agent-center/domain";
import { displayUnitNumber } from "@/lib/finance/unitDisplay";

describe("Demostración comercial", () => {
    const demo = { communityId: DEFAULT_COMMUNITY_ID, communityName: "Condominio Demo Principal", role: "admin" } as const;
    it("exige identidad de comunidad y rol de administrador", () => {
        expect(isDemoAdmin(demo)).toBe(true);
        expect(isDemoAdmin({ ...demo, role: "resident" })).toBe(false);
        expect(isDemoAdmin({ ...demo, role: "concierge" })).toBe(false);
        expect(isDemoAdmin({ ...demo, communityId: "different" })).toBe(false);
        expect(isDemoAdmin({ ...demo, communityName: "Otro" })).toBe(false);
        expect(isDemoAdmin(null)).toBe(false);
    });
    it("cada consulta corresponde a tres participantes y texto comercial", () => {
        for (const poll of demoConsultations) {
            expect(poll.results.reduce<number>((sum, [, votes]) => sum + votes, 0)).toBe(3);
            expect(poll.title).not.toMatch(/prueba|F0[0-9]|demo/i);
        }
    });
    it.each([["B-101","B","B-101"],["101","B","B-101"],["A-101","A","A-101"],["101","","101"],["B-101","B2","B2-B-101"]])("rotula %s en torre %s", (number,tower,expected) => {
        expect(displayUnitNumber(number, tower)).toBe(expected);
    });
});
