import type { HealthNotice } from "@/lib/types";

/** Avisos calculados en el servidor. No pide datos nuevos ni los guarda. */
export function HealthNotices({ notices }: { notices: HealthNotice[] }) {
    if (!notices.length) return null;
    return (
        <section aria-label="Avisos para tu hogar" className="space-y-2">
            <h3 className="text-lg font-semibold cc-text-primary">Avisos para tu hogar</h3>
            <ul className="space-y-2">
                {notices.map(notice => (
                    <li key={notice.id} className="rounded-xl border p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                        <p className="font-semibold cc-text-primary">{notice.title}</p>
                        <p className="mt-1 text-sm leading-relaxed cc-text-secondary">{notice.body}</p>
                        <p className="mt-2 flex flex-wrap gap-x-4">
                            {notice.topicId && (
                                <a href={`#tema-${notice.topicId}`} className="inline-flex min-h-11 items-center text-sm font-medium underline">Ver la regla</a>
                            )}
                            {notice.kind === "better_plan" && (
                                <a href="#health-comparison-title" className="inline-flex min-h-11 items-center text-sm font-medium underline">Verlo en la comparación</a>
                            )}
                        </p>
                    </li>
                ))}
            </ul>
        </section>
    );
}
