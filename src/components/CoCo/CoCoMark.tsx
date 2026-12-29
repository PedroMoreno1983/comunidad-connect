import styles from './CoCoMark.module.css';

/** CoCo: dos C que forman los ojos de un búho bajo un mismo techo. */
export function CoCoMark({ className, size, motion = "idle", color = 'currentColor' }: { motion?: "idle" | "typing" | "thinking"; className?: string; size?: number; color?: string }) {
    return (
        <svg viewBox="0 0 48 48" width={size} height={size} className={[styles.owl, className].filter(Boolean).join(" ")} data-motion={motion} aria-hidden="true" fill="none">
            <path d="M5 8Q14 8 24 15Q34 8 43 8L40 18Q43 24 40 31Q36 40 24 43Q12 40 8 31Q5 24 8 18Z" fill={color} />
            <g stroke="var(--cc-coco-face, var(--cc-paper, #fff9f1))" strokeLinecap="round" strokeWidth="3">
                <path d="M20 20a6.6 6.6 0 1 0 0 9M37 20a6.6 6.6 0 1 0 0 9" />
                <path data-eyes="" d="M16 24.5v.2M33 24.5v.2" strokeWidth="4" />
            </g>
            <path d="M20.5 32Q24 30 27.5 32L24 36Z" fill="var(--cc-coco-beak, #dd8145)" />
        </svg>
    );
}
