import { describe, expect, it } from "vitest";
import { healthAnnualCost, parseAnnualCopaysClp } from "@/lib/health/annualCosts";

describe("annual health cost scenarios", () => {
    it("keeps an unknown copay distinct from a confirmed zero", () => {
        expect(healthAnnualCost(40_000, "")).toEqual({ fixedClp: 480_000, copaysClp: null, totalClp: null });
        expect(healthAnnualCost(40_000, "0").totalClp).toBe(480_000);
    });

    it("does not guess a missing monthly amount", () => {
        expect(healthAnnualCost(null, "150.000")).toEqual({ fixedClp: null, copaysClp: 150_000, totalClp: null });
        expect(healthAnnualCost(0, "150.000").totalClp).toBe(150_000);
    });

    it("combines today's monthly amount with user-provided annual copays", () => {
        expect(healthAnnualCost(186_573, "150.000").totalClp).toBe(2_388_876);
    });

    it.each([" ", "-100", "100,50", "2.50", "1.5.000", "1000000000", "$5.000", "1e2"])("rejects invalid copays: %s", value => {
        expect(parseAnnualCopaysClp(value)).toBeNull();
    });

    it("rejects unsafe monthly amounts", () => {
        expect(healthAnnualCost(Number.MAX_SAFE_INTEGER, "0").totalClp).toBeNull();
        expect(healthAnnualCost(-1, "0").totalClp).toBeNull();
        expect(healthAnnualCost(Number.NaN, "0").totalClp).toBeNull();
    });
});
