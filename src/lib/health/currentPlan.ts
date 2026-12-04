export type HealthPriceInputUnit = 'CLP' | 'UF';

/** UI parser. Blank means unknown, never zero. Allow standard Chilean grouping only. */
export function parseHealthCurrentPrice(raw: string, unit: HealthPriceInputUnit): number | null {
    const text = raw.trim();
    if (!text) return null;
    const valid = unit === 'CLP'
        ? /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(text)
        : /^\d+(?:[.,]\d{1,4})?$/.test(text);
    if (!valid) return null;
    const value = Number(unit === 'CLP' ? text.replace(/\./g, '') : text.replace(',', '.'));
    return Number.isFinite(value) && value > 0 && value <= (unit === 'CLP' ? 30_000_000 : 500) ? value : null;
}

/** Only actual/estimated comparable monthly amounts, never an inferred coverage or copay saving. */
export function healthMonthlyPriceDelta(baseline: number | null | undefined, candidate: number | null | undefined): number | null {
    if (baseline == null || candidate == null || !Number.isFinite(baseline) || !Number.isFinite(candidate) || baseline < 0 || candidate < 0) return null;
    return Math.round(candidate) - Math.round(baseline);
}
