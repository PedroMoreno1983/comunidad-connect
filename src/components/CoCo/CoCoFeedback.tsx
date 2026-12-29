"use client";

import { useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { CocoQualityService } from "@/lib/api";

/** "¿Te sirvió?" bajo la última respuesta de CoCo. Se puede cambiar la respuesta. */
export function CoCoFeedback({ outcomeId }: { outcomeId: string }) {
    const [choice, setChoice] = useState<boolean | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(false);

    const answer = async (helpful: boolean) => {
        if (saving || helpful === choice) return;
        setSaving(true);
        setError(false);
        try {
            await CocoQualityService.sendFeedback(outcomeId, helpful);
            setChoice(helpful);
        } catch {
            setError(true);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="flex flex-wrap items-center gap-1 text-xs text-[var(--cc-ink-muted)]" role="group" aria-label="¿Te sirvió esta respuesta?">
            <span className="mr-1">{choice === null ? "¿Te sirvió?" : "Gracias por avisar."}</span>
            {([[true, "Sí", ThumbsUp], [false, "No", ThumbsDown]] as const).map(([helpful, label, Icon]) => (
                <button
                    key={label}
                    type="button"
                    onClick={() => void answer(helpful)}
                    disabled={saving}
                    aria-pressed={choice === helpful}
                    className={`inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 font-semibold transition-colors hover:bg-[var(--cc-copper-tint)] disabled:opacity-50 ${choice === helpful ? "bg-[var(--cc-copper-tint)] text-[var(--cc-copper-text)]" : ""}`}
                >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {label}
                </button>
            ))}
            {error && <span role="alert" className="text-[var(--cc-rose-text)]">No se pudo guardar.</span>}
        </div>
    );
}
