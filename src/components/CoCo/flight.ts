export type Point = { x: number; y: number };
export function fraction(value: number) {
    return Math.max(0, Math.min(1, value));
}
export function flightPoint(start: Point, dx: number, dy: number, width: number, height: number): Point {
    return {
        x: fraction(start.x + dx / Math.max(1, width)),
        y: fraction(start.y + dy / Math.max(1, height)),
    };
}
export function readPoint(value: string | null): Point | null {
    if (!value) return null;
    try {
        const p = JSON.parse(value);
        if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) return { x: fraction(p.x), y: fraction(p.y) };
    } catch { /* Ignore invalid preferences. */ }
    return null;
}
