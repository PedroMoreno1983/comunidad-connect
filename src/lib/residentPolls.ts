import { pollTiming } from "./pollTiming";
import type { PollWithVoteState } from "./types";

export function residentPolls(polls: PollWithVoteState[], now: number) {
    const activePolls: PollWithVoteState[] = [];
    const closedPolls: PollWithVoteState[] = [];
    let nextChange = Infinity;
    // Las dos consultas pueden coincidir justo en el límite. Prevalece el historial.
    for (const poll of new Map(polls.map(p => [p.id, p])).values()) {
        const timing = pollTiming(poll, now);
        if (timing.active) {
            activePolls.push(poll);
            nextChange = Math.min(nextChange, timing.nextChange);
        } else {
            closedPolls.push({ ...poll, status: "closed" });
        }
    }
    closedPolls.sort((a, b) => Date.parse(b.endDate) - Date.parse(a.endDate));
    return { activePolls, closedPolls, nextChange };
}
