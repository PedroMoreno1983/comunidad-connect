/**
 * Descarga media de Twilio y transcribe audios con Gemini si hay clave.
 * No registra el contenido ni el secreto.
 */

import { extractPdfText } from '@/lib/coco/pdfText';
import { transcribeAudio } from '@/lib/coco/transcribeAudio';
import { MAX_INBOUND_BYTES, twilioMediaUrlAllowed, type InboundMediaRef, understandInboundMedia } from '@/lib/coco/inboundMedia';

/**
 * Twilio entrega el archivo con una redirección a su CDN. Solo se sigue hacia
 * hosts de Twilio o el almacenamiento que usa, y sin la credencial.
 */
export function twilioRedirectAllowed(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && (/(^|\.)(twilio\.com|twiliocdn\.com)$/i.test(url.hostname)
            || (/^s3[a-z0-9.-]*\.amazonaws\.com$/i.test(url.hostname) && url.pathname.startsWith('/media.twiliocdn.com/')));
    } catch {
        return false;
    }
}

/**
 * La cuenta va en la URL del archivo. El número compartido con Norma es de la
 * cuenta de DataWise (COCO_TWILIO_AUTH_TOKEN); la vía directa, de TWILIO_*.
 */
export function twilioCredentialsFor(url: string, env: Record<string, string | undefined> = process.env): string | null {
    const account = /\/Accounts\/(AC[0-9a-f]{32})\//i.exec(url)?.[1];
    if (!account) return null;
    const direct = env.TWILIO_ACCOUNT_SID?.trim();
    const token = (account === direct ? env.TWILIO_AUTH_TOKEN : env.COCO_TWILIO_AUTH_TOKEN)?.trim();
    return token ? `Basic ${Buffer.from(`${account}:${token}`).toString('base64')}` : null;
}

async function fetchTwilioMedia(url: string): Promise<{ bytes: Buffer; contentType: string } | null> {
    const authorization = twilioCredentialsFor(url);
    if (!twilioMediaUrlAllowed(url) || !authorization) return null;
    const signal = AbortSignal.timeout(12_000);
    let response = await fetch(url, { redirect: 'manual', headers: { Authorization: authorization }, signal });
    for (let hop = 0; hop < 2 && response.status >= 300 && response.status < 400; hop += 1) {
        const next = new URL(response.headers.get('location') || '', response.url || url).toString();
        if (!twilioRedirectAllowed(next)) return null;
        response = await fetch(next, { redirect: 'manual', signal });
    }
    if (!response.ok) {
        console.error('[CoCo WhatsApp] Twilio no entregó el adjunto', response.status);
        return null;
    }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_INBOUND_BYTES) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_INBOUND_BYTES) return null;
    return { bytes, contentType: (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() };
}

export async function readWhatsAppAttachments(items: InboundMediaRef[]) {
    return understandInboundMedia(items, {
        fetchMedia: url => fetchTwilioMedia(url),
        transcribe: (bytes, contentType) => transcribeAudio(bytes, contentType),
        extractPdf: bytes => extractPdfText(bytes),
    });
}
