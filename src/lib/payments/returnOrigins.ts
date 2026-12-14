import { CANONICAL_SITE_URL, PUBLIC_SITE_URL } from '@/lib/config';

/**
 * Orígenes a los que la pasarela puede devolver a la persona tras pagar.
 *
 * En producción solo el sitio público y el canónico (y lo que se agregue a
 * PAYMENT_RETURN_ORIGINS, separado por comas, p. ej. un dominio de staging).
 * localhost se acepta solo fuera de producción, en cualquier puerto, para no
 * mantener una lista de puertos de desarrollo dentro del código de pagos.
 */
export function paymentReturnOrigins(env: Partial<Record<string, string | undefined>> = process.env): string[] {
    const configured = (env.PAYMENT_RETURN_ORIGINS || '')
        .split(',')
        .map(value => value.trim())
        .filter(Boolean);
    const origins = new Set<string>();
    for (const candidate of [PUBLIC_SITE_URL, CANONICAL_SITE_URL, ...configured]) {
        try {
            const parsed = new URL(candidate);
            if (parsed.protocol === 'https:') {
                origins.add(parsed.origin);
                // El mismo sitio con y sin www.
                const host = parsed.hostname;
                origins.add(`https://${host.startsWith('www.') ? host.slice(4) : `www.${host}`}`);
            } else if (isLoopback(parsed.hostname)) {
                origins.add(parsed.origin);
            }
        } catch {
            // Valor mal escrito en la variable: se ignora.
        }
    }
    return [...origins];
}

function isLoopback(hostname: string) {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function isAllowedPaymentReturnUrl(
    url: string,
    env: Partial<Record<string, string | undefined>> = process.env,
): boolean {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    if (parsed.username || parsed.password) return false;
    if (env.NODE_ENV !== 'production' && parsed.protocol === 'http:' && isLoopback(parsed.hostname)) return true;
    return paymentReturnOrigins(env).includes(parsed.origin);
}
