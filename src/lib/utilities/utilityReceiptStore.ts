import 'server-only';

import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { UTILITY_RECEIPT_LIMIT, type UtilityReceiptKey } from './receiptKeys';

const TABLE = 'resident_utility_receipts';
const METADATA = 'account_id, period, recorded_at';

const receiptExtensions = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
} as const;
type ReceiptMimeType = keyof typeof receiptExtensions;

export class UtilityReceiptError extends Error {
    constructor(message: string, public readonly status: number) { super(message); }
}

function isReceiptMime(value: unknown): value is ReceiptMimeType {
    return typeof value === 'string' && Object.hasOwn(receiptExtensions, value);
}

function assertSize(size: number) {
    if (!size) throw new UtilityReceiptError('Selecciona un comprobante.', 400);
    if (size > UTILITY_RECEIPT_LIMIT) throw new UtilityReceiptError('El comprobante debe pesar hasta 1,5 MB.', 413);
}

/** Checks the contents, not the name. Images are re-encoded without metadata. */
export async function prepareUtilityReceipt(file: File) {
    assertSize(file.size);
    const source = Buffer.from(await file.arrayBuffer());
    let mime: ReceiptMimeType;
    let bytes: Buffer;
    try {
        if (source.subarray(0, 5).toString('ascii') === '%PDF-' && /%%EOF\s*$/.test(source.subarray(-64).toString('latin1'))) {
            mime = 'application/pdf';
            const document = await PDFDocument.load(source, { updateMetadata: false });
            if (document.getPageCount() < 1 || document.getPageCount() > 20) throw new Error('page_count');
            bytes = source;
        } else {
            const image = sharp(source, { limitInputPixels: 16_000_000, failOn: 'error' });
            const info = await image.metadata();
            if ((info.format !== 'jpeg' && info.format !== 'png') || (info.pages ?? 1) !== 1) throw new Error('format');
            mime = info.format === 'png' ? 'image/png' : 'image/jpeg';
            const upright = image.rotate();
            bytes = await (mime === 'image/png' ? upright.png() : upright.jpeg({ quality: 88 })).toBuffer();
        }
        if (file.type && file.type !== 'application/octet-stream' && file.type !== mime) throw new Error('declared_mime');
    } catch {
        throw new UtilityReceiptError('Sube un JPG, PNG o PDF válido de hasta 20 páginas, sin contraseña.', 415);
    }
    assertSize(bytes.length);
    return { mime, bytes };
}

export async function addUtilityReceipt(userId: string, key: UtilityReceiptKey, file: File) {
    const { mime, bytes } = await prepareUtilityReceipt(file);
    const { error } = await getSupabaseAdmin().rpc('add_resident_utility_receipt', {
        p_user_id: userId, p_account_id: key.accountId, p_period: key.period, p_recorded_at: key.recordedAt,
        p_mime_type: mime, p_content: '\\x' + bytes.toString('hex'),
    });
    if (error?.code === 'P0002') throw new UtilityReceiptError('No encontramos ese pago en tu historial. Actualiza Cuentas e inténtalo de nuevo.', 404);
    if (error?.code === '23505') throw new UtilityReceiptError('Ese pago ya tiene un comprobante. Elimínalo antes de adjuntar otro.', 409);
    if (error?.code === 'P0001') throw new UtilityReceiptError('Puedes guardar hasta 24 comprobantes. Elimina uno para adjuntar otro.', 409);
    if (error) throw error;
}

export async function listUtilityReceiptKeys(userId: string): Promise<UtilityReceiptKey[]> {
    const { data, error } = await getSupabaseAdmin().from(TABLE).select(METADATA).eq('user_id', userId);
    if (error) throw error;
    return (data ?? []).map(row => ({ accountId: row.account_id, period: row.period, recordedAt: row.recorded_at }));
}

export async function readUtilityReceipt(userId: string, key: UtilityReceiptKey) {
    const { data, error } = await getSupabaseAdmin().from(TABLE).select('mime_type, content')
        .eq('user_id', userId).eq('account_id', key.accountId).eq('period', key.period).eq('recorded_at', key.recordedAt).maybeSingle();
    if (error) throw error;
    if (!data || !isReceiptMime(data.mime_type) || typeof data.content !== 'string' || !/^\\x[0-9a-f]+$/i.test(data.content)) {
        throw new UtilityReceiptError('No encontramos ese comprobante.', 404);
    }
    return { mime: data.mime_type, bytes: Uint8Array.from(Buffer.from(data.content.slice(2), 'hex')),
        name: `comprobante-${key.period}.${receiptExtensions[data.mime_type]}` };
}

export async function deleteUtilityReceipt(userId: string, key: UtilityReceiptKey) {
    const { data, error } = await getSupabaseAdmin().from(TABLE).delete()
        .eq('user_id', userId).eq('account_id', key.accountId).eq('period', key.period).eq('recorded_at', key.recordedAt)
        .select('period').maybeSingle();
    if (error) throw error;
    if (!data) throw new UtilityReceiptError('No encontramos ese comprobante.', 404);
}
