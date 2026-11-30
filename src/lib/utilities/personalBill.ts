import { matchPersonalProvider, normalizeCustomerNumber } from './providers';
import type { PersonalBillExtract } from '@/lib/types';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const EMPTY: PersonalBillExtract = {
    customerNumber: null, dueDate: null, amount: null, provider: null, company: null, servicePeriod: null, source: 'text',
};

export function isBillDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(value)) return false;
    const time = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function isBillPeriod(value: unknown): value is string {
    return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function formatBillPeriod(period: string | null | undefined): string | null {
    if (!isBillPeriod(period)) return null;
    const [year, month] = period.split('-');
    return `${MONTHS[Number(month) - 1]} ${year}`;
}

export function hasBillData(bill: Pick<PersonalBillExtract, 'customerNumber' | 'dueDate' | 'amount' | 'provider' | 'company' | 'servicePeriod'>) {
    return Boolean(bill.customerNumber || bill.dueDate || bill.amount !== null || bill.provider || bill.company || bill.servicePeriod);
}

/**
 * Un PDF con texto se queda en el lector actual. Uno escaneado (casi sin
 * letras) pasa a visión. Si el lector ya encontró un dato, manda el texto
 * aunque la boleta sea corta.
 */
export function pdfUsesTextPath(text: string, parsed: PersonalBillExtract) {
    if (parsed.customerNumber || parsed.dueDate || parsed.amount !== null || parsed.servicePeriod) return true;
    return text.replace(/\s/g, '').length >= 200;
}

function periodOf(year: string, month: string): string | null {
    const value = `${year}-${month.padStart(2, '0')}`;
    return isBillPeriod(value) && Number(year) >= 1990 && Number(year) <= 2100 ? value : null;
}

/** Mes del consumo. Si hay dos meses distintos, queda vacío para que lo confirme el titular. */
export function extractServicePeriod(source: string): string | null {
    const found = new Set<string>();
    const range = /\b(?:periodo|mes)(?:\s+de)?(?:\s+(?:consumo|facturacion|facturado|servicio|lectura))?\s*[:.]?\s*(?:del?\s+)?(\d{1,2})[./-](\d{1,2})[./-](\d{4})\s*(?:al?|hasta)\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/g;
    for (const match of source.matchAll(range)) {
        const period = periodOf(match[6], match[5]);
        if (period) found.add(period);
    }
    if (found.size > 1) return null;
    if (found.size === 1) return [...found][0];

    const word = new RegExp(`\\b(?:periodo|mes)(?:\\s+de)?(?:\\s+(?:consumo|facturacion|facturado|servicio|lectura))?\\s*[:.]?\\s*(${MONTHS.join('|')}|setiembre)\\s+(?:de\\s+)?(\\d{4})`, 'g');
    for (const match of source.matchAll(word)) {
        const month = String(MONTHS.indexOf(match[1] === 'setiembre' ? 'septiembre' : match[1]) + 1);
        const period = periodOf(match[2], month);
        if (period) found.add(period);
    }
    const numeric = /\b(?:periodo|mes)(?:\s+de)?(?:\s+(?:consumo|facturacion|facturado|servicio|lectura))?\s*[:.]?\s*(?:(\d{4})[./-](0?[1-9]|1[0-2])|(0?[1-9]|1[0-2])[./-](\d{4}))(?!\d)/g;
    for (const match of source.matchAll(numeric)) {
        const period = match[1] ? periodOf(match[1], match[2]) : periodOf(match[4], match[3]);
        if (period) found.add(period);
    }
    return found.size === 1 ? [...found][0] : null;
}

/** Si hay dos valores distintos en un campo, queda pendiente de revisión. */
export function parsePersonalBill(text: string): PersonalBillExtract {
    const source = text.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ').toLowerCase();
    const dates = new Set<string>();
    for (const match of source.matchAll(/(?:fecha\s+(?:de\s+)?vencimiento|vencimiento|vence|pagar\s+hasta|pague\s+hasta)\s*(?:el\s+)?[:.]?\s*(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[./-](\d{1,2})[./-](\d{4})|(\d{1,2})\s+(?:de\s+)?([a-z]+)\s+(?:de[l]?\s+)?(\d{4}))\b/g)) {
        const [, isoYear, isoMonth, isoDay, numericDay, numericMonth, numericYear, wordDay, monthName, wordYear] = match;
        const monthIndex = MONTHS.indexOf(monthName === 'setiembre' ? 'septiembre' : monthName);
        const month = isoMonth ?? numericMonth ?? (monthIndex >= 0 ? String(monthIndex + 1) : '');
        if (!month) continue;
        const date = [isoYear ?? numericYear ?? wordYear, month.padStart(2, '0'), (isoDay ?? numericDay ?? wordDay).padStart(2, '0')].join('-');
        if (isBillDate(date)) dates.add(date);
    }

    const amounts = new Set<number>();
    for (const match of source.matchAll(/(?:total\s+a\s+pagar|monto\s+a\s+pagar)\s*[:.]?\s*(?:clp\s*)?\$?\s*(-?(?:\d{1,3}(?:\.\d{3})+|\d+))(?![\d.,])/g)) {
        const amount = Number(match[1].replaceAll('.', ''));
        if (Number.isSafeInteger(amount) && amount >= 0 && amount <= 2_147_483_647) amounts.add(amount);
    }

    const identifiers = new Set<string>();
    for (const match of source.matchAll(/(?:n[.°ºo\s]*(?:umero)?\s*(?:de\s+)?(?:cliente|servicio|cuenta)|(?:codigo\s+(?:de\s+)?|id\s+)(?:cliente|servicio))\s*[:#]?\s*(\d[\d.]{1,24}\s*-\s*[\dk]|\d[\d.]{2,24})(?![\d./-])/g)) {
        identifiers.add(normalizeCustomerNumber(match[1]));
    }

    const provider = matchPersonalProvider(source.slice(0, 500));
    return {
        ...EMPTY,
        customerNumber: identifiers.size === 1 ? [...identifiers][0] : null,
        dueDate: dates.size === 1 ? [...dates][0] : null,
        amount: amounts.size === 1 ? [...amounts][0] : null,
        provider: provider?.id ?? null,
        company: provider?.name ?? null,
        servicePeriod: extractServicePeriod(source),
    };
}

/** Lo que devuelve la visión, pasado por las mismas validaciones que el texto. No inventa. */
export function visionToPersonalBill(parsed: Record<string, unknown>): PersonalBillExtract {
    const customerNumber = normalizeCustomerNumber(parsed.customerNumber) || null;
    const companyRaw = String(parsed.company ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const provider = matchPersonalProvider(companyRaw);
    const dueRaw = String(parsed.dueDate ?? '').slice(0, 10);
    const periodRaw = String(parsed.servicePeriod ?? '').trim();
    const rawAmount = parsed.amount;
    const amountFromNumber = typeof rawAmount === 'number' && Number.isSafeInteger(rawAmount) ? rawAmount : null;
    const amountFromText = typeof rawAmount === 'string' && /^\d{1,10}$/.test(rawAmount.trim()) ? Number(rawAmount.trim()) : null;
    const amount = amountFromNumber ?? amountFromText;
    return {
        customerNumber,
        dueDate: isBillDate(dueRaw) ? dueRaw : null,
        amount: amount !== null && amount > 0 && amount <= 2_147_483_647 ? amount : null,
        provider: provider?.id ?? null,
        company: companyRaw || provider?.name || null,
        servicePeriod: isBillPeriod(periodRaw) ? periodRaw : null,
        source: 'vision',
    };
}
