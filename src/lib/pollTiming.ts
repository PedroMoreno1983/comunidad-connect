import type { Poll } from "@/lib/types";

const DAY = 86_400_000;

export function pollTiming(poll: Pick<Poll, "status" | "endDate">, now: number) {
    const remaining = Date.parse(poll.endDate) - now;
    if (poll.status !== "active" || !(remaining > 0)) {
        return { active: false, closingSoon: false, label: "—", nextChange: Infinity };
    }
    const days = Math.ceil(remaining / DAY);
    return {
        active: true,
        closingSoon: days <= 3,
        label: days === 1 ? "1 día" : days + " días",
        nextChange: now + remaining - (days - 1) * DAY,
    };
}
