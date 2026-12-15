import type { FamilyMemory, FamilyPreferences, FamilyPurchase, FamilyQuote } from '@/lib/types';

export const defaults: FamilyPreferences = {listId: '', brands: '', maxStores: 2, weekly: false, threshold: 0};
export const WEEK = 7 * 86400000;

export function chileDate(now = new Date()) {
    return new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}

export function pesos(n: unknown): n is number {
    return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n < 1000000000;
}

export function balance(rows: FamilyPurchase[], month: string) {
    return rows.filter(row => row.day.slice(0,7) === month)
        .reduce((sum, row) => sum + row.reference - row.paid, 0);
}

export function loadFamily(raw: string | null): FamilyMemory | null {
    if (!raw) return null;
    const memory: FamilyMemory = JSON.parse(raw);
    const p = memory?.preferences;
    if (!p || typeof p.listId !== 'string' || typeof p.brands !== 'string' || p.brands.length > 100
        || ![1,2,3,4].includes(p.maxStores) || typeof p.weekly !== 'boolean' || !(p.threshold === 0 || pesos(p.threshold))
        || !Array.isArray(memory.purchases) || memory.purchases.some(row => !row || typeof row.id !== 'string'
            || typeof row.day !== 'string' || !pesos(row.reference) || !pesos(row.paid))) throw Error('Datos locales inválidos');
    return memory;
}

export function priceChange(previous: FamilyMemory['last'], version: string, quote: FamilyQuote) {
    if (!previous || previous.version !== version || !pesos(previous.total) || quote.missing.length) return null;
    return previous.total - quote.total;
}

export function familyScope(userId: string, community?: string | null) {
    return 'cc:family:v1:' + userId + ':' + (community ?? 'personal');
}

// Solo preferencias, nunca los montos del registro familiar. La persona revisa
// el borrador y decide si lo envía a CoCo.
export function shoppingDraft(p?: FamilyPreferences) {
    return 'Compara mi última lista del súper con despacho en hasta ' + (p?.maxStores ?? 2)
        + ' tiendas.' + (p?.brands ? ' Si hay equivalentes, prioriza estas marcas: ' + p.brands + '.' : '')
        + ' Dime qué productos faltan y si conviene comprar en una sola tienda.';
}
