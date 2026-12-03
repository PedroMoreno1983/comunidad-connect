import type { HealthCoverageComparisonBlock, HealthPlan, HealthPublishedCoverageComparison, HealthPublishedCoverageDelta } from '@/lib/types/health';

export function publishedPercentage(value: number | null | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

export function hasSamePublishedCoverageBasis(current: Pick<HealthPlan, 'period' | 'careMode'>, candidate: Pick<HealthPlan, 'period' | 'careMode'>): boolean {
    return current.careMode === candidate.careMode
        && /^\d{4}(0[1-9]|1[0-2])$/.test(current.period)
        && current.period === candidate.period;
}

function publishedDelta(current: number | null, candidate: number | null): HealthPublishedCoverageDelta | null {
    const original = publishedPercentage(current);
    const alternate = publishedPercentage(candidate);
    if (original === null || alternate === null) return null;
    return { current: original, candidate: alternate, points: Math.round((alternate - original) * 100) / 100 || 0 };
}

export function coverageComparisonBlockCopy(status: HealthCoverageComparisonBlock): string {
    switch (status) {
        case 'unidentified': return 'Identifica tu plan actual para comparar sus porcentajes publicados.';
        case 'different_mode': return 'Cambia la modalidad. No comparamos porcentajes: pueden referirse a redes distintas.';
        case 'different_period': return 'El período de los datos es distinto o no está disponible. No calculamos diferencias entre porcentajes.';
    }
}

/** Compares the two generic catalog columns only; not provider coverage, copays, or the individual contract. */
export function comparePublishedCoverage(current: HealthPlan | null, candidate: HealthPlan): HealthPublishedCoverageComparison {
    if (!current) return { status: 'unidentified' };
    if (current.careMode !== candidate.careMode) return { status: 'different_mode' };
    if (!hasSamePublishedCoverageBasis(current, candidate)) return { status: 'different_period' };
    return {
        status: 'same_basis',
        ambulatory: publishedDelta(current.ambulatoryPct, candidate.ambulatoryPct),
        hospital: publishedDelta(current.hospitalPct, candidate.hospitalPct),
    };
}
