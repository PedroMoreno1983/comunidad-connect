import {
    HEALTH_CLINIC_BRANCHES, type HealthClinicCoverageEvidence, type HealthClinicId,
    type HealthClinicSelection, type HealthPlan,
} from '@/lib/types/health';
import { consaludClinicEvidence } from './clinicEvidence/consalud';
import { consaludAnnexEvidence } from './clinicEvidence/consaludAnnex';

const evidence: readonly HealthClinicCoverageEvidence[] = [...consaludClinicEvidence, ...consaludAnnexEvidence];

export const HEALTH_VERIFIED_CLINICS = [...new Set(evidence.map(item => item.clinicId))].map(id => ({
    id,
    label: HEALTH_CLINIC_BRANCHES[id],
})).sort((a, b) => a.label.localeCompare(b.label, 'es-CL'));

export const HEALTH_CLINIC_EVIDENCE_STATS = {
    branches: HEALTH_VERIFIED_CLINICS.length,
    plans: new Set(evidence.map(item => JSON.stringify([item.isapreCode, item.planCode, item.catalogPeriod, item.careMode]))).size,
    insurers: new Set(evidence.map(item => item.isapreCode)).size,
};

/** Never interpret user text or an unknown branch as documentary evidence. */
export function readHealthClinicSelection(value: string): HealthClinicSelection {
    return HEALTH_VERIFIED_CLINICS.find(item => item.id === value)?.id ?? (value === 'other' ? 'other' : '');
}

export function healthClinicLabel(selection: HealthClinicSelection): string | undefined {
    return HEALTH_VERIFIED_CLINICS.find(item => item.id === selection)?.label ?? (selection === 'other' ? 'Otra clínica' : undefined);
}

const byClinic = new Map<HealthClinicId, HealthClinicCoverageEvidence[]>();
for (const item of evidence) {
    const group = byClinic.get(item.clinicId) ?? [];
    group.push(item);
    byClinic.set(item.clinicId, group);
}

export function healthClinicEvidenceFor(selection: HealthClinicSelection): ReadonlyArray<HealthClinicCoverageEvidence> {
    return selection === '' || selection === 'other' ? [] : byClinic.get(selection) ?? [];
}

/** Coverage is only identified by the exact clinic, insurer, plan code, period, and network. */
export function matchHealthClinicCoverage(selection: HealthClinicSelection, plan: Pick<HealthPlan, 'isapreCode' | 'code' | 'period' | 'careMode'> | null): HealthClinicCoverageEvidence | null {
    if (!plan) return null;
    return healthClinicEvidenceFor(selection).find(item =>
        item.isapreCode === plan.isapreCode && item.planCode === plan.code &&
        item.catalogPeriod === plan.period && item.careMode === plan.careMode,
    ) ?? null;
}
