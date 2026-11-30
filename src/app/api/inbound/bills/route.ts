import { NextRequest, NextResponse } from 'next/server';
import { handleInboundEmail, verifySvixSignature } from '@/lib/finance/billsInbox';
import { handlePersonalInbound } from '@/lib/utilities/personalInbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Webhook de Resend (email.received). Si la dirección es de una comunidad,
 * la boleta entra a su bandeja. Si es la dirección personal de un residente,
 * queda como propuesta en sus cuentas. Se verifica la firma con
 * RESEND_INBOUND_WEBHOOK_SECRET; sin firma válida no se procesa nada.
 */
export async function POST(req: NextRequest) {
    const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET || '';
    if (!secret) return NextResponse.json({ error: 'Recepción de boletas no configurada.' }, { status: 503 });
    const body = await req.text();
    const valid = verifySvixSignature({
        secret, body,
        id: req.headers.get('svix-id'), timestamp: req.headers.get('svix-timestamp'), signature: req.headers.get('svix-signature'),
    });
    if (!valid) return NextResponse.json({ error: 'Firma inválida.' }, { status: 401 });
    try {
        const event = JSON.parse(body) as Parameters<typeof handleInboundEmail>[0];
        const community = await handleInboundEmail(event);
        if (community && typeof community === 'object' && 'ignored' in community && community.ignored === 'unknown_recipient') {
            return NextResponse.json(await handlePersonalInbound(event));
        }
        return NextResponse.json(community);
    } catch (error) {
        console.error('[inbound bills]', error);
        // 500: Resend reintenta; cada adjunto se procesa una sola vez.
        return NextResponse.json({ error: 'No se pudo procesar el correo.' }, { status: 500 });
    }
}
