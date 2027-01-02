"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { CoCoLiveReply } from "@/lib/types";

/** Distancia al final, en píxeles, dentro de la que el chat sigue al texto. */
const FOLLOW_DISTANCE = 120;

/** La respuesta mientras CoCo la escribe (children), o lo que está consultando. */
export function CoCoLiveBubble({ live, className, children }: { live: CoCoLiveReply | null; className: string; children?: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);

    // Sigue al texto solo si la persona está al final: si subió a leer, no se la mueve.
    useEffect(() => {
        const list = ref.current?.closest<HTMLElement>(".overflow-y-auto");
        if (live && list && list.scrollHeight - list.scrollTop - list.clientHeight < FOLLOW_DISTANCE) list.scrollTop = list.scrollHeight;
    }, [live]);

    return (
        // El lector de pantalla anuncia la respuesta terminada, no cada palabra.
        <div ref={ref} className={`min-w-0 break-words ${className}`} aria-live="off" data-testid="coco-live">
            {children && <div className="whitespace-pre-wrap">{children}</div>}
            <div className={`flex items-center gap-1.5 ${children ? "mt-2" : ""}`}>
                {[0, 150, 300].map(delay => (
                    <span key={delay} aria-hidden="true" className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--cc-copper)] motion-reduce:animate-none" style={{ animationDelay: `${delay}ms` }} />
                ))}
                {live?.status && <span className="ml-1.5 text-xs opacity-75">{live.status}…</span>}
            </div>
        </div>
    );
}
