import type { HealthBenefitKey, HealthPlan, HealthPlanBenefit } from '../types/health';

/**
 * Cuánto devuelve un plan por prestaciones frecuentes, en libre elección.
 * Es el porcentaje publicado y el tope por atención: no es un copago, porque
 * lo que se paga depende del precio que cobre cada clínica.
 */

export const HEALTH_BENEFIT_LABELS: Record<HealthBenefitKey, { label: string; group: 'ambulatorio' | 'hospitalario' }> = {
    consulta_general: { label: 'Consulta de medicina general', group: 'ambulatorio' },
    hemograma: { label: 'Hemograma', group: 'ambulatorio' },
    perfil_lipidico: { label: 'Perfil lipídico', group: 'ambulatorio' },
    ecografia_abdominal: { label: 'Ecografía abdominal', group: 'ambulatorio' },
    mamografia: { label: 'Mamografía bilateral', group: 'ambulatorio' },
    papanicolau: { label: 'Papanicolau', group: 'ambulatorio' },
    parto: { label: 'Parto normal (honorarios médicos)', group: 'hospitalario' },
    cesarea: { label: 'Cesárea (honorarios médicos)', group: 'hospitalario' },
    colecistectomia: { label: 'Vesícula por laparoscopía (honorarios médicos)', group: 'hospitalario' },
};

export interface HealthBenefitRow {
    key: HealthBenefitKey;
    label: string;
    pct: number;
    /** Lo máximo que devuelve por atención, en pesos al valor de la UF de hoy. */
    capClp: number | null;
    cap: 'none' | 'known' | 'unknown';
}

export function benefitCapClp(benefit: HealthPlanBenefit, ufValue: number): number | null {
    if (!benefit.cap || !(benefit.cap.value > 0)) return null;
    return Math.round(benefit.cap.unit === 'UF' ? benefit.cap.value * ufValue : benefit.cap.value);
}

export function healthBenefitRows(plan: Pick<HealthPlan, 'benefits'> | null | undefined, ufValue: number): HealthBenefitRow[] {
    const benefits = plan?.benefits;
    if (!benefits) return [];
    return (Object.keys(HEALTH_BENEFIT_LABELS) as HealthBenefitKey[]).flatMap(key => {
        const benefit = benefits[key];
        if (!benefit || !Number.isFinite(benefit.pct) || benefit.pct < 0 || benefit.pct > 100) return [];
        const capClp = benefitCapClp(benefit, ufValue);
        return [{
            key, label: HEALTH_BENEFIT_LABELS[key].label, pct: benefit.pct, capClp,
            cap: !benefit.capped ? 'none' as const : capClp === null ? 'unknown' as const : 'known' as const,
        }];
    });
}
