import { supabaseAdmin } from '@/lib/supabase/supabaseAdmin';

export type SolidarityContributionOutcome = 'recorded' | 'duplicate' | 'skipped' | 'failed';

/** Aporte al Fondo de Solidaridad guardado en payment_metadata al crear el cobro. */
export function contributionFromPaymentMetadata(metadata: Record<string, unknown>): {
    amount: number;
    payerProfileId: string | null;
} {
    const amount = Math.round(Number(metadata.contribution_amount) || 0);
    const payer = typeof metadata.payer_profile_id === 'string' && metadata.payer_profile_id
        ? metadata.payer_profile_id
        : null;
    return { amount: amount > 0 ? amount : 0, payerProfileId: payer };
}

/**
 * Registra el aporte voluntario que la persona sumó al pagar su gasto común en
 * línea. Antes ese monto se cobraba y no quedaba en ningún lado.
 *
 * Se llama solo después de que la pasarela confirmó el pago por el monto
 * esperado. Es idempotente por la referencia de la pasarela. No lanza: el pago
 * del gasto común ya quedó imputado y un fallo aquí no debe hacer que la
 * pasarela reintente para siempre; queda en el log para conciliarlo.
 */
export async function recordOnlineSolidarityContribution(input: {
    communityId: string;
    expenseId: string;
    metadata: Record<string, unknown>;
    reference: string;
}): Promise<SolidarityContributionOutcome> {
    const { amount, payerProfileId } = contributionFromPaymentMetadata(input.metadata);
    if (amount <= 0 || !input.communityId || !input.expenseId || !input.reference) return 'skipped';

    const { data, error } = await supabaseAdmin.rpc('record_online_solidarity_contribution', {
        p_community_id: input.communityId,
        p_expense_id: input.expenseId,
        p_user_id: payerProfileId,
        p_amount: amount,
        p_payment_reference: input.reference,
    });
    if (error) {
        console.error('[payments] No se pudo registrar el aporte solidario', {
            expenseId: input.expenseId,
            reference: input.reference,
            amount,
            error: error.message,
        });
        return 'failed';
    }
    return data === 'duplicate' ? 'duplicate' : 'recorded';
}
