"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Copy, MessageCircle, UserPlus } from "lucide-react";
import { NeighborInviteService } from "@/lib/api";
import type { InviteNeighborsButtonProps, NeighborInviteShare } from "@/lib/types";

/**
 * "Invitar vecinos por WhatsApp": el enlace personal del residente, con el
 * mensaje listo. Se carga al montar para que el botón sea un enlace directo
 * (abrir WhatsApp después de una espera lo bloquean los celulares).
 */
export function InviteNeighborsButton({ variant = "primary" }: InviteNeighborsButtonProps) {
    const [invite, setInvite] = useState<NeighborInviteShare | null>(null);
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        let cancelled = false;
        NeighborInviteService.myInvite().then(result => { if (!cancelled) setInvite(result); }).catch(() => undefined);
        return () => { cancelled = true; };
    }, []);

    if (!invite) return null;
    const primary = variant === "primary";
    const actions = (
        <div className="flex flex-wrap items-center gap-2">
            <a href={invite.whatsappUrl} target="_blank" rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
                style={primary ? { background: "var(--cc-sage)", color: "#fff" } : { border: "1px solid var(--cc-line-strong)", color: "var(--cc-ink)" }}>
                <MessageCircle className="h-4 w-4" /> Invitar vecinos por WhatsApp
            </a>
            <button type="button"
                onClick={() => { void navigator.clipboard.writeText(invite.url).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }); }}
                className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold cc-text-secondary hover:bg-black/5">
                <Copy className="h-3.5 w-3.5" /> {copied ? "Enlace copiado" : "Copiar enlace"}
            </button>
        </div>
    );
    if (primary) return actions;

    return (
        <details className="group mt-1 text-sm cc-text-secondary">
            <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-lg px-2 font-medium hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current [&::-webkit-details-marker]:hidden">
                <UserPlus size={16} aria-hidden />
                Invitar vecinos
                <ChevronDown size={16} aria-hidden className="group-open:rotate-180" />
            </summary>
            <div className="grid gap-2 px-2 pb-3 [&_a]:min-h-11 [&_button]:min-h-11">
                <p>La administración confirmará que tus vecinos viven aquí.</p>
                {actions}
            </div>
        </details>
    );
}
