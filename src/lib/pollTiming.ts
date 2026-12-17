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

const zone = "America/Santiago";
const civilDay = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
});

export function pollDay(now = new Date(), daysAhead = 0) {
    const today = civilDay.format(now);
    return new Date(Date.parse(today) + daysAhead * DAY).toISOString().slice(0, 10);
}

// Una fecha sin hora incluye todo el día chileno. Los instantes con zona
// explícita conservan su hora, por ejemplo los enviados por integraciones.
export function pollDeadline(value: string): string | null {
    const instant = Date.parse(value);
    if (!Number.isFinite(instant)) return null;
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
        return /T.*(Z|[+-][0-9]{2}:[0-9]{2})$/i.test(value) ? new Date(instant).toISOString() : null;
    }
    if (new Date(instant).toISOString().slice(0, 10) !== value) return null;

    // Buscar el cambio de fecha local también cubre medianoches omitidas
    // y la hora repetida al finalizar el horario de verano.
    let low = instant + DAY / 2;
    let high = low + DAY;
    while (high - low > 1) {
        const mid = Math.floor((low + high) / 2);
        if (civilDay.format(mid) === value) low = mid;
        else high = mid;
    }
    return new Date(low).toISOString();
}

export function formatPollDate(value: string) {
    return new Date(value).toLocaleDateString("es-CL", { timeZone: zone });
}
