/**
 * Cuánto de un pago en línea se imputa a la cuota de gastos comunes.
 *
 * Al crear el link (create-haulmer-link) se guarda en `payment_metadata`:
 * - `base_amount`: lo que la unidad debía de esa cuota en ese momento, más el
 *   aporte adicional.
 * - `contribution_amount`: el aporte adicional voluntario.
 * - `service_fee`: el cargo por servicio de la pasarela, si lo paga el residente.
 *
 * A la cuota va solo la deuda que se cobró (`base_amount - contribution_amount`),
 * nunca el monto bruto de la cuota (`expenses.amount`): si la unidad ya había
 * abonado parte, acreditar la cuota entera dejaba un crédito que nadie pagó.
 * El cargo por servicio no es de la comunidad y el aporte adicional se registra
 * por separado.
 */
function money(value: unknown): number {
    const amount = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(amount) ? Math.round(amount) : 0;
}

export function expensePortionOfOnlinePayment(
    metadata: Record<string, unknown>,
    paidAmount: number,
): number {
    const paid = money(paidAmount);
    if (paid <= 0) return 0;

    const fee = Math.max(0, money(metadata.service_fee));
    const contribution = Math.max(0, money(metadata.contribution_amount));
    const base = money(metadata.base_amount);

    // Links creados antes de guardar base_amount: lo pagado menos lo que no es cuota.
    const portion = base > 0 ? base - contribution : paid - fee - contribution;

    // Nunca se acredita más de lo que efectivamente entró para la cuota.
    return Math.max(0, Math.min(portion, paid - fee - contribution));
}

/**
 * Llaves de `payment_metadata` que pertenecen al libro de la unidad, no al
 * intento de pago. Un intento nuevo no puede borrarlas: sin
 * `legacy_settled_amount` la cuota vuelve a cobrar lo que se saldó antes del
 * libro, y sin `ledger_reconciled` la conciliación puede congelar como pagado
 * histórico un saldo que nadie pagó.
 */
const LEDGER_METADATA_KEYS = ['ledger_reconciled', 'legacy_settled_amount'] as const;

export function ledgerMetadataToKeep(previous: unknown): Record<string, unknown> {
    if (!previous || typeof previous !== 'object' || Array.isArray(previous)) return {};
    const source = previous as Record<string, unknown>;
    return Object.fromEntries(
        LEDGER_METADATA_KEYS.filter(key => source[key] !== undefined).map(key => [key, source[key]]),
    );
}
