/**
 * Mixed-encoding plan names in the official catalog: some Spanish characters
 * arrive as UTF-8 inside a Latin-1 record (e.g. ESENCIAL SANTA MARÍA, 202609).
 * Fix only recognized Spanish sequences, preserving genuine Latin-1, other
 * fields, and all plan identifiers. Also works on names already imported.
 */
const spanishUtf8 = new Map(
    [...'ÁÉÍÓÚÜÑáéíóúüñ¡¿°ªº'].map(char => [
        String.fromCharCode(...new TextEncoder().encode(char)),
        char,
    ]),
);

export function normalizeHealthPlanName(value: string): string {
    return value.replace(/[\u00C2\u00C3][\u0080-\u00BF]/g, sequence => spanishUtf8.get(sequence) ?? sequence);
}
