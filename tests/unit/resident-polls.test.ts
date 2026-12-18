import { expect, it } from "vitest";
import { residentPolls } from "@/lib/residentPolls";
import type { PollWithVoteState } from "@/lib/types";

const poll = {
    id: "demo", status: "active", endDate: new Date(10000).toISOString(),
    totalVotes: 3, hasVotedInit: false,
} as PollWithVoteState;

it("mueve la consulta al historial al vencer aunque no llegue otra respuesta", () => {
    const before = residentPolls([poll], 9999);
    expect(before.activePolls).toEqual([poll]);
    expect(before.nextChange).toBe(10000);
    const after = residentPolls([poll], before.nextChange);
    expect(after.activePolls).toEqual([]);
    expect(after.closedPolls).toEqual([{ ...poll, status: "closed" }]);
    expect(after.nextChange).toBe(Infinity);
});

it("evita duplicar un cierre simultáneo y conserva los votos finales", () => {
    const other = { ...poll, id: "other" };
    const result = residentPolls([poll, other, { ...poll, status: "closed", totalVotes: 4 }], 9000);
    expect(result.activePolls).toEqual([other]);
    expect(result.closedPolls).toMatchObject([{ id: "demo", totalVotes: 4 }]);
});
