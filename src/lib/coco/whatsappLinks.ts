import { CANONICAL_SITE_URL } from '@/lib/config';

/**
 * En el chat web, "[Finanzas](/admin/finanzas)" abre Convive. Por WhatsApp hay que mandar el
 * dominio: el número compartido completa los enlaces relativos con el de Norma.
 */
export function withConviveLinks(text: string): string {
    return text.replace(/\]\(\/(?!\/)/g, `](${CANONICAL_SITE_URL}/`);
}
