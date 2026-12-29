"use client";

import { useEffect, useId, useRef, useState, type MouseEventHandler, type PointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { CoCoMark } from './CoCoMark';
import { flightPoint, readPoint, type Point } from './flight';
import styles from './CoCoMark.module.css';

const key = 'convive.coco.position.v1';
const arrows: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

type Props = {
    resident: boolean;
    motion: 'idle' | 'typing' | 'thinking';
    onClick: MouseEventHandler<HTMLButtonElement>;
    open?: boolean;
    children?: ReactNode;
};

export function CoCoFlight({ resident, motion, onClick, open, children }: Props) {
    const helpId = useId();
    const [keyboardFlight, setKeyboardFlight] = useState(false);
    const landed = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [point, setPoint] = useState<Point | null>(null);
    const [flying, setFlying] = useState(false);
    const drag = useRef<{ id: number; x: number; y: number; start: Point; original: Point | null; last?: Point } | null>(null);
    const suppressClick = useRef(false);
    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            if (drag.current) return;
            try { setPoint(readPoint(sessionStorage.getItem(key))); } catch { /* Private storage unavailable. */ }
        });
        return () => { cancelAnimationFrame(frame); clearTimeout(landed.current); };
    }, []);
    function save(p: Point | null) {
        setPoint(p);
        try {
            if (p) sessionStorage.setItem(key, JSON.stringify(p));
            else sessionStorage.removeItem(key);
        } catch { /* Keep the position in memory. */ }
    }
    function geometry(button: HTMLButtonElement) {
        const bounds = button.parentElement!.getBoundingClientRect();
        const box = button.getBoundingClientRect();
        const width = Math.max(1, bounds.width - box.width);
        const height = Math.max(1, bounds.height - box.height);
        return { width, height, start: { x: (box.left - bounds.left) / width, y: (box.top - bounds.top) / height } };
    }
    function stop(event: PointerEvent<HTMLButtonElement>, cancel = false) {
        const tracked = drag.current;
        if (!tracked || event.pointerId !== tracked.id) return;
        drag.current = null;
        setFlying(false);
        if (cancel) setPoint(tracked.original);
        else if (tracked.last) save(tracked.last);
    }
    const full = open === undefined;
    const label = full ? 'Ir a escribirle a CoCo' : open ? 'Cerrar CoCo' : 'Abrir CoCo';
    const left = point ? point.x * 100 + '%' : undefined;
    const top = point ? point.y * 100 + '%' : undefined;
    return (
        <div className={styles.sky} data-resident={resident} data-chat={full} data-left={!!point && point.x < 0.5} data-moved={!!point} data-open={!!open} data-flying={flying}>
            {open && <div className={styles.panel} style={point ? {
                '--anchor-x': 'calc(' + left + ' - ' + point.x * 56 + 'px)',
                '--anchor-y': 'calc(' + top + ' - ' + point.y * 56 + 'px)',
            } as React.CSSProperties : undefined}>{children}</div>}
            <span id={helpId} className="sr-only">Arrastra para mover a CoCo o usa las flechas. Pulsa Inicio para restablecer la posición.</span>
            <button type="button" aria-expanded={open} aria-label={label}
                aria-describedby={helpId}
                title={label + ' · Arrastra para mover'}
                className={styles.perch}
                style={point ? { left, top, '--dock-x': '-' + left, translate: '-' + left + ' -' + top } as React.CSSProperties : undefined}
                onPointerDown={event => {
                    if (!event.isPrimary || event.button !== 0 || drag.current) return;
                    suppressClick.current = false;
                    const { start } = geometry(event.currentTarget);
                    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start, original: point };
                    event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={event => {
                    const tracked = drag.current;
                    if (!tracked || tracked.id !== event.pointerId) return;
                    const dx = event.clientX - tracked.x;
                    const dy = event.clientY - tracked.y;
                    if (!tracked.last && Math.hypot(dx, dy) < 6) return;
                    suppressClick.current = true;
                    const { width, height } = geometry(event.currentTarget);
                    tracked.last = flightPoint(tracked.start, dx, dy, width, height);
                    setFlying(true);
                    setPoint(tracked.last);
                }}
                onPointerUp={event => stop(event)}
                onPointerCancel={event => stop(event, true)}
                onLostPointerCapture={event => stop(event, true)}
                onKeyDown={event => {
                    if (event.altKey || event.ctrlKey || event.metaKey || drag.current) return;
                    if (event.key === 'Home') { event.preventDefault(); save(null); return; }
                    const delta = arrows[event.key];
                    if (!delta) return;
                    event.preventDefault();
                    const { start, width, height } = geometry(event.currentTarget);
                    clearTimeout(landed.current);
                    setKeyboardFlight(true);
                    landed.current = setTimeout(() => setKeyboardFlight(false), 420);
                    const step = event.shiftKey ? 48 : 16;
                    save(flightPoint(point ?? start, delta[0] * step, delta[1] * step, width, height));
                }}
                onClick={event => {
                    if (event.detail && suppressClick.current) { event.preventDefault(); return; }
                    onClick(event);
                }}>
                <CoCoMark motion={flying || keyboardFlight ? 'flying' : motion} className={styles.face} />
                {open && !flying && <X className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-[#70321f] p-0.5 text-white ring-2 ring-white" />}
            </button>
        </div>
    );
}
