import 'server-only';

import type { EmailDeliveryResult } from '@/lib/types';

/** Correo comercial por la función de Supabase que guarda la credencial de envío. */
export async function deliverCommercialEmail(to: string, subject: string, html: string): Promise<EmailDeliveryResult> {
    try {
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        if (!supabaseUrl || !serviceRoleKey) {
            return { sent: false, error: 'Canal de correo no configurado.' };
        }

        const response = await fetch(`${supabaseUrl}/functions/v1/commercial-email`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${serviceRoleKey}`,
                apikey: serviceRoleKey,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ to, subject, html }),
            signal: AbortSignal.timeout(10_000),
        });
        const result = await response.json().catch(() => ({})) as { id?: string; error?: string };
        if (!response.ok || !result.id) {
            return { sent: false, error: result.error || 'El canal de correo rechazo la entrega.' };
        }
        return { sent: true, id: result.id };
    } catch {
        return {
            sent: false,
            error: 'No se pudo entregar el correo.',
        };
    }
}
