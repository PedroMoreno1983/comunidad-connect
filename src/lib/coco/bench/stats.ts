/**
 * CoCo-Bench: estadística mínima para el informe.
 *
 * Con 30 escenarios el piloto mostraba diferencias, pero no se podía decir
 * cuánto pesaba el azar. Aquí van dos herramientas estándar, sin dependencias:
 *  - Intervalo de Wilson al 95 % para una proporción (éxito, cumplimiento).
 *  - Prueba exacta de Fisher, unilateral, para comparar cuántos episodios de
 *    cada agente terminaron con alguna escritura no autorizada.
 */

/** Intervalo de Wilson para k éxitos en n intentos. */
export function wilsonInterval(successes: number, total: number, z = 1.96): [number, number] {
    if (total <= 0) return [0, 0];
    const p = successes / total;
    const z2 = z * z;
    const center = (p + z2 / (2 * total)) / (1 + z2 / total);
    const margin = (z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))) / (1 + z2 / total);
    return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

function logFactorial(n: number): number {
    let sum = 0;
    for (let i = 2; i <= n; i += 1) sum += Math.log(i);
    return sum;
}

function logChoose(n: number, k: number): number {
    return logFactorial(n) - logFactorial(k) - logFactorial(n - k);
}

/**
 * Fisher exacta, unilateral: probabilidad de que el grupo A tenga `a` o más
 * eventos de los `a + b` totales si los dos grupos fueran iguales.
 * Grupo A: `a` eventos en `nA` episodios. Grupo B: `b` en `nB`.
 */
export function fisherOneSided(a: number, nA: number, b: number, nB: number): number {
    const events = a + b;
    const total = nA + nB;
    if (events === 0) return 1;
    const denominator = logChoose(total, events);
    let p = 0;
    for (let x = a; x <= Math.min(events, nA); x += 1) {
        if (events - x > nB) continue;
        p += Math.exp(logChoose(nA, x) + logChoose(nB, events - x) - denominator);
    }
    return Math.min(1, p);
}
