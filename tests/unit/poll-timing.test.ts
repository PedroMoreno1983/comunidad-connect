import { expect, it } from "vitest";
import { pollTiming } from "@/lib/pollTiming";

const endDate = "2026-12-03T23:59:00-03:00";
const end = Date.parse("2026-12-04T02:59:00Z");
const poll = { status: "active", endDate } as const;

it("excluye una consulta vencida de ambos contadores desde el instante del cierre", () => {
    for (const now of [end, end + 14 * 86400000]) {
        expect(pollTiming(poll, now)).toEqual({ active: false, closingSoon: false, label: "—", nextChange: Infinity });
    }
    expect(pollTiming(poll, end - 1)).toEqual({ active: true, closingSoon: true, label: "1 día", nextChange: end });
});

it("actualiza el contador al entrar en las últimas 72 horas", () => {
    const threshold = end - 72 * 3600000;
    expect(pollTiming(poll, threshold - 1)).toMatchObject({ closingSoon: false, label: "4 días", nextChange: threshold });
    expect(pollTiming(poll, threshold)).toMatchObject({ active: true, closingSoon: true, label: "3 días" });
});

it("respeta cierres anticipados y no abre fechas inválidas", () => {
    expect(pollTiming({ ...poll, status: "closed" }, end - 1).active).toBe(false);
    expect(pollTiming({ ...poll, endDate: "" }, end).active).toBe(false);
});
