import styles from './CoCoMark.module.css';

/** CoCo: dos C que forman los ojos de un búho bajo un mismo techo. */
export function CoCoMark({ className, size, motion = "idle", color = 'currentColor' }: { motion?: "idle" | "typing" | "thinking" | "flying"; className?: string; size?: number; color?: string }) {
    return (
        <svg viewBox="0 0 48 48" width={size} height={size} className={[styles.owl, className].filter(Boolean).join(" ")} data-motion={motion} aria-hidden="true" fill="none">
            {motion === 'flying' && <g fill={color} stroke="#864027" strokeWidth="1.5" strokeLinejoin="round">
                <path data-wing="left" d="M10 22Q-2 19-17 8Q-17 16-11 20L-15 19Q-13 27-6 28L-10 29Q-4 37 11 32Z" />
                <path data-wing="right" d="M38 22Q50 19 65 8Q65 16 59 20L63 19Q61 27 54 28L58 29Q52 37 37 32Z" />
            </g>}
            <path d="M5 8Q14 8 24 15Q34 8 43 8L40 18Q43 24 40 31Q36 40 24 43Q12 40 8 31Q5 24 8 18Z" fill={color} />
            <g data-lids=""><g stroke="var(--cc-coco-face, var(--cc-paper, #fff9f1))" strokeLinecap="round" strokeWidth="3">
                <path d="M20 20a6.6 6.6 0 1 0 0 9M37 20a6.6 6.6 0 1 0 0 9" />
                <path data-eyes="" d="M16 24.5v.2M33 24.5v.2" strokeWidth="4" />
            </g></g>
            <path d="M20.5 32Q24 30 27.5 32L24 36Z" fill="var(--cc-coco-beak, #dd8145)" />
        </svg>
    );
}
