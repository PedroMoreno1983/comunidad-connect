import { normalizeCustomerNumber } from './providers';

/** Tope de una foto que llega por correo, antes de achicarla. El PDF con texto también cabe. */
export const INBOUND_BILL_LIMIT = 8 * 1024 * 1024;
export const MAX_INBOUND_ATTACHMENTS = 4;
export const MAX_PENDING_PROPOSALS = 40;

const PERSONAL_TYPES = new Map([
    ['application/pdf', 'pdf'],
    ['image/jpeg', 'jpeg'],
    ['image/jpg', 'jpeg'],
    ['image/png', 'png'],
    ['image/heic', 'heic'],
    ['image/heif', 'heif'],
]);

const INLINE_NAME = /^(image\d*|logo|logos|signature|firma|icon|spacer|pixel|banner|header|footer)(\.[a-z0-9]+)?$/i;

/**
 * Un logo o una firma incrustada no es la boleta. El PDF sí lo es, aunque
 * el correo lo marque como inline.
 */
export function isInlineBillAsset(item: { filename?: string; content_type?: string; size?: number; content_disposition?: string }): boolean {
    const kind = personalAttachmentKind(item);
    if (!kind || kind === 'application/pdf') return false;
    if (String(item.content_disposition || '').toLowerCase().includes('inline')) return true;
    const base = (String(item.filename || '').split(/[/\\]/).pop() || '').toLowerCase();
    if (INLINE_NAME.test(base)) return true;
    return typeof item.size === 'number' && item.size > 0 && item.size < 20_000;
}

/** Tipo que sabemos leer, por el content-type o por la extensión si el correo no lo dice. */
export function personalAttachmentKind(item: { content_type?: string; filename?: string }): string | null {
    const type = String(item.content_type || '').toLowerCase();
    if (PERSONAL_TYPES.has(type)) return type === 'image/jpg' ? 'image/jpeg' : type;
    const name = String(item.filename || '').toLowerCase();
    if (name.endsWith('.pdf')) return 'application/pdf';
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.heic')) return 'image/heic';
    if (name.endsWith('.heif')) return 'image/heif';
    return null;
}

/** Texto visible de un correo HTML, sin scripts ni estilos. */
export function htmlToText(html: string): string {
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(\d+);/g, (_match, digits: string) => {
            const code = Number(digits);
            return code > 31 && code < 65536 ? String.fromCharCode(code) : ' ';
        })
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80_000);
}

/**
 * Asocia la boleta a una cuenta del titular solo si el n° de cliente coincide
 * con una sola. Si coincide con dos, no elige.
 */
export function pickMatchingAccount<T extends { id: string; customerNumber: string }>(accounts: T[], customerNumber: string | null) {
    if (!customerNumber) return { accountId: null as string | null, ambiguous: false };
    const needle = normalizeCustomerNumber(customerNumber);
    const hits = accounts.filter(account => normalizeCustomerNumber(account.customerNumber) === needle);
    if (hits.length === 1) return { accountId: hits[0].id, ambiguous: false };
    return { accountId: null, ambiguous: hits.length > 1 };
}
