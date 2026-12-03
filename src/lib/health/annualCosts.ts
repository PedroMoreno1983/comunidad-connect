const MAX_ANNUAL_COPAYS_CLP = 999_999_999;

/** Blank is unknown. A user who has confirmed no copay can explicitly enter 0. */
export function parseAnnualCopaysClp(input: string): number | null {
    const text = input.trim();
    if (!/^(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})$/.test(text)) return null;
    const clp = Number(text.replace(/\./g, ''));
    return clp <= MAX_ANNUAL_COPAYS_CLP ? clp : null;
}

export function healthAnnualCost(monthlyClp: number | null, copays: string) {
    const fixedClp = monthlyClp !== null && Number.isSafeInteger(monthlyClp) && monthlyClp >= 0 && monthlyClp <= Number.MAX_SAFE_INTEGER / 12
        ? monthlyClp * 12 : null;
    const copaysClp = parseAnnualCopaysClp(copays);
    const total = fixedClp !== null && copaysClp !== null ? fixedClp + copaysClp : null;
    return { fixedClp, copaysClp, totalClp: total !== null && Number.isSafeInteger(total) ? total : null };
}
