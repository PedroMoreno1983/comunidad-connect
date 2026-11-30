/** Tokens por página de PDF leída con visión: Claude cobra ~1.500–3.000 (texto + imagen de la página). */
export const PDF_TOKENS_PER_PAGE = 2_300;

/**
 * Páginas de un PDF en base64, contando los objetos /Type /Page. Si el PDF las
 * guarda comprimidas (object streams) se usa /Count del árbol de páginas, y si
 * tampoco está, el peso (~1 página cada 200 KB de escaneo).
 */
export function pdfPageCountFromBase64(data: string): number {
    if (!data) return 0;
    const raw = Buffer.from(data, 'base64').toString('latin1');
    const pages = raw.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
    if (pages > 0) return pages;
    const counts = [...raw.matchAll(/\/Count\s+(\d+)/g)].map(match => Number(match[1])).filter(Number.isFinite);
    if (counts.length) return Math.max(...counts);
    return Math.max(1, Math.ceil(Math.floor(data.length * 0.75) / 200_000));
}

/** Estimación por página, no por peso: un escaneo de 8 MB y 42 páginas son ~97 mil tokens. */
export function estimatePdfTokens(data: string) {
    return Math.max(1, pdfPageCountFromBase64(data)) * PDF_TOKENS_PER_PAGE;
}
