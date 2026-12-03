import type { HealthClinicCoverageEvidence, HealthClinicId, HealthClinicSelection, HealthPlan } from '@/lib/types/health';

export const HEALTH_VERIFIED_CLINICS = [
    { id: 'bupa-santiago', label: 'Clínica Bupa Santiago' },
    { id: 'redsalud-santiago', label: 'Clínica RedSalud Santiago' },
    { id: 'indisa-providencia', label: 'Clínica Indisa Providencia' },
] as const satisfies ReadonlyArray<{ id: HealthClinicId; label: string }>;

const catalogPeriod = '202609';
const reviewedOn = '2026-12-03';
const sourcePage = 2;
const plans = [
    {
        planCode: '13-FCL3307-26',
        planName: 'LIFE FOCUS 330 7 26',
        sourceUrl: 'https://publicaproductos.consalud.cl/PKG_PLN_PLANES/Full/13-FCL3307-26#page=2',
        byClinic: { 'bupa-santiago': [90, 70], 'redsalud-santiago': [90, 70], 'indisa-providencia': [80, 70] },
    },
    {
        planCode: '13-LF147-26',
        planName: 'LIFE FULL 140 07 26',
        sourceUrl: 'https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/13-LF147-26-FULL.pdf#page=2',
        byClinic: { 'bupa-santiago': [90, 70], 'redsalud-santiago': [100, 70], 'indisa-providencia': [100, 70] },
    },
    {
        planCode: '13-LF187-26',
        planName: 'LIFE FULL 180 07 26',
        sourceUrl: 'https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/13-LF187-26-FULL.pdf#page=2',
        byClinic: { 'bupa-santiago': [90, 80], 'redsalud-santiago': [100, 80], 'indisa-providencia': [100, 80] },
    },
] as const;

// Curated tables on page 2 of the official Consalud PDFs, joined to the individual plans
// in the 202609 Superintendencia catalog. Never carry forward to another period or infer
// coverage from the plan's name or a clinic with a similar name.
const evidence: ReadonlyArray<HealthClinicCoverageEvidence> = plans.flatMap(plan => HEALTH_VERIFIED_CLINICS.map(({ id }) => ({
    clinicId: id,
    isapreCode: 107,
    planCode: plan.planCode,
    planName: plan.planName,
    catalogPeriod,
    careMode: 'preferente',
    hospitalAndMajorOutpatientPct: plan.byClinic[id][0],
    outpatientPct: plan.byClinic[id][1],
    sourceUrl: plan.sourceUrl,
    sourcePage,
    reviewedOn,
})));

export function readHealthClinicSelection(value: string): HealthClinicSelection {
    return HEALTH_VERIFIED_CLINICS.find(item => item.id === value)?.id ?? (value === 'other' ? 'other' : '');
}

export function healthClinicLabel(selection: HealthClinicSelection): string | undefined {
    return HEALTH_VERIFIED_CLINICS.find(item => item.id === selection)?.label ?? (selection === 'other' ? 'Otra clínica' : undefined);
}

export function healthClinicEvidenceFor(selection: HealthClinicSelection): ReadonlyArray<HealthClinicCoverageEvidence> {
    return evidence.filter(item => item.clinicId === selection);
}

/** Coverage is only identified by the exact clinic, insurer, plan code, period, and network. */
export function matchHealthClinicCoverage(selection: HealthClinicSelection, plan: Pick<HealthPlan, 'isapreCode' | 'code' | 'period' | 'careMode'> | null): HealthClinicCoverageEvidence | null {
    if (!plan) return null;
    return evidence.find(item =>
        item.clinicId === selection && item.isapreCode === plan.isapreCode
        && item.planCode === plan.code && item.catalogPeriod === plan.period
        && item.careMode === plan.careMode
    ) ?? null;
}
