import { expect, it } from "vitest";
import { pollDay, pollDeadline } from "@/lib/pollTiming";

it.each([
    ["2026-12-19", "2026-12-20T02:59:59.999Z"],
    ["2026-07-15", "2026-07-16T03:59:59.999Z"],
    ["2026-04-04", "2026-04-05T03:59:59.999Z"],
    ["2026-09-05", "2026-09-06T03:59:59.999Z"],
])("incluye el último milisegundo de %s en Santiago", (day, expected) => {
    expect(pollDeadline(day)).toBe(expected);
    expect(pollDay(new Date(expected))).toBe(day);
    expect(pollDay(new Date(Date.parse(expected) + 1))).not.toBe(day);
});

it("rechaza fechas imposibles y respeta instantes explícitos", () => {
    expect(pollDeadline("2026-02-30")).toBeNull();
    expect(pollDeadline("2026-12-19T17:00:00-03:00")).toBe("2026-12-19T20:00:00.000Z");
    expect(pollDay(new Date("2026-12-19T01:00:00Z"), 7)).toBe("2026-12-25");
});
