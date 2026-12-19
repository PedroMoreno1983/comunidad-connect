// Usar el identificador completo, incluidos los ceros iniciales. Un nombre
// comercial puede corresponder a varios envases y no identifica una ficha.
export function productUrlForStore(store: unknown, value: unknown, sku: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  if (store !== 'Lider') return value;
  const raw = value.trim();
  if (!sku || /[\\\s]|(?:^|\/)\.{1,2}\//.test(raw)) return undefined;
  try {
    const url = raw.startsWith('/ip/') ? new URL(raw, 'https://www.lider.cl') : new URL(raw);
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !['super.lider.cl', 'www.lider.cl', 'lider.cl'].includes(url.hostname)) return undefined;
    const match = /^\/ip\/((?:[^/]+\/)*[^/]+)\/(\d+)\/?$/.exec(url.pathname);
    if (!match || match[2] !== String(sku).trim()) return undefined;
    const segments = match[1].split('/').map(decodeURIComponent);
    if (segments.some(part => !/^[\p{L}\p{N}._ -]+$/u.test(part) || /^(undefined|null)$/i.test(part))
        || segments.at(-1)?.toLowerCase() === 'producto') return undefined;
    return 'https://www.lider.cl/ip/' + segments.map(encodeURIComponent).join('/') + '/' + match[2];
  } catch {
    return undefined;
  }
}
