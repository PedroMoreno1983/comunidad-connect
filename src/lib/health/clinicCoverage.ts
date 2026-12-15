import {
    HEALTH_CLINIC_BRANCHES, type HealthClinicCoverageEvidence, type HealthClinicId,
    type HealthClinicSelection, type HealthPlan,
} from '../types/health';
import { octoberEvidence } from './clinicEvidence/october2026';
import { consaludClinicEvidence } from './clinicEvidence/consalud';
import { commercialSheets } from './clinicEvidence/commercial';
import imported from './clinicEvidence/imported.json';
import { consaludAnnexEvidence } from './clinicEvidence/consaludAnnex';

export const HEALTH_IMPORTED_CLINICS: Readonly<Partial<Record<HealthClinicId, string>>> = imported.branches;
export const HEALTH_CURATED_CLINIC_EVIDENCE = [...consaludClinicEvidence, ...consaludAnnexEvidence, ...octoberEvidence];
// JSON is emitted by the validated offline importer, then reviewed in version control.
export const HEALTH_CLINIC_EVIDENCE: readonly HealthClinicCoverageEvidence[] = [
    ...HEALTH_CURATED_CLINIC_EVIDENCE, ...(imported.evidence as HealthClinicCoverageEvidence[]),
];
const branches: Readonly<Partial<Record<HealthClinicId, string>>> = { ...HEALTH_IMPORTED_CLINICS, ...HEALTH_CLINIC_BRANCHES };
export const MARKET_CLINIC_SHEETS = [...HEALTH_CLINIC_EVIDENCE, ...commercialSheets];
const evidence = MARKET_CLINIC_SHEETS;

export function healthClinicPlanKey(isapreCode: number, planCode: string, period: string, mode: string | null) {
    return JSON.stringify([isapreCode, planCode, period, mode]);
}

export const HEALTH_VERIFIED_CLINICS = [...new Set(evidence.map(item => item.clinicId))].flatMap(id => branches[id] ? [{ id, label: branches[id] }] : []).sort((a, b) => a.label.localeCompare(b.label, 'es-CL'));

export const HEALTH_CLINIC_EVIDENCE_STATS = {
    branches: HEALTH_VERIFIED_CLINICS.length,
    plans: new Set(evidence.map(item => JSON.stringify([item.isapreCode, item.planCode]))).size,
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
    if (selection === '' || selection === 'other') return [];
    // El explorador muestra cada plan una vez. El cálculo de una cotización
    // sigue usando el corte exacto del catálogo y conserva el histórico.
    const latest = new Map<string, HealthClinicCoverageEvidence>();
    for (const row of byClinic.get(selection) ?? []) {
        const key = JSON.stringify([row.isapreCode, row.planCode, row.careMode]);
        const previous = latest.get(key);
        if (!previous || previous.catalogPeriod < row.catalogPeriod) latest.set(key, row);
    }
    return [...latest.values()];
}

/** Coverage is only identified by the exact clinic, insurer, plan code, period, and network. */
export function matchMarketClinicSheet(selection: HealthClinicSelection, plan: Pick<HealthPlan, 'isapreCode' | 'code' | 'period' | 'careMode'> | null): HealthClinicCoverageEvidence | null {
    if (!plan || selection === '' || selection === 'other') return null;
    return byClinic.get(selection)?.find(item =>
        item.isapreCode === plan.isapreCode && item.planCode === plan.code &&
        item.catalogPeriod === plan.period && item.careMode === plan.careMode,
    ) ?? null;
}

/** Savings calculations require a primary source. */
export function matchHealthClinicCoverage(selection: HealthClinicSelection, plan: Pick<HealthPlan, 'isapreCode' | 'code' | 'period' | 'careMode'> | null): HealthClinicCoverageEvidence | null {
    const sheet = matchMarketClinicSheet(selection, plan);
    return sheet?.externalCopy ? null : sheet;
}
