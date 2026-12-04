import type { HealthAdvisorInput, HealthComparisonGoalResult, HealthPlanQuote } from '@/lib/types/health';
import { matchHealthClinicCoverage } from './clinicCoverage';
import { comparePublishedCoverage, publishedPercentage } from './coverageComparison';

type GoalInput = Pick<HealthAdvisorInput, 'goal' | 'clinicId' | 'baselineSystem'>;
const MAX_RESULTS = 3;

export function filterHealthComparisonGoal(
    quotes: HealthPlanQuote[],
    current: HealthPlanQuote | null,
    reportedClp: number | null,
    fonasaClp: number,
    input: GoalInput,
): { alternatives: HealthPlanQuote[]; goalResult: HealthComparisonGoalResult } | undefined {
    const goal = input.goal;
    if (!goal || goal === 'balanced') return undefined;
    const eligible = quotes.filter(item => Number.isFinite(item.monthlyClp) && item.monthlyClp > 0 &&
        !(item.plan.isapreCode === current?.plan.isapreCode && item.plan.code === current?.plan.code));
    const price = (a: HealthPlanQuote, b: HealthPlanQuote) => a.monthlyClp - b.monthlyClp;
    const result = (matches: HealthPlanQuote[], status = matches.length ? 'matched' as const : 'empty' as const) => ({
        alternatives: matches.slice(0, MAX_RESULTS),
        goalResult: { goal, status, total: matches.length, ...(goal === 'clinic' ? { clinicId: input.clinicId } : {}) },
    });
    const reason = (quote: HealthPlanQuote, text: string) => ({ ...quote, reasons: [text, ...quote.reasons] });

    if (goal === 'save') {
        const baseline = input.baselineSystem === 'fonasa' ? fonasaClp : current?.monthlyClp ?? reportedClp;
        const ordered = [...eligible].sort(price);
        if (baseline === null || !Number.isFinite(baseline)) return {
            alternatives: ordered.slice(0, MAX_RESULTS),
            goalResult: { goal, total: ordered.length, status: 'no_price_baseline' },
        };
        return result(ordered.filter(item => item.monthlyClp < baseline).map(item =>
            reason(item, 'Valor mensual estimado menor al actual, antes de copagos. Revisa qué cobertura cambia.')));
    }

    if (goal === 'clinic') {
        const matches = eligible.flatMap(quote => {
            const evidence = input.clinicId ? matchHealthClinicCoverage(input.clinicId, quote.plan) : null;
            if (!evidence) return [];
            const legs = [evidence.hospitalAndMajorOutpatientPct, evidence.outpatientPct].filter(value => (publishedPercentage(value) ?? 0) > 0).length;
            if (!legs) return [];
            return [{ quote: reason(quote, legs === 2 ? 'Ficha de esta sede con porcentajes hospitalarios y ambulatorios.'
                : 'Ficha de esta sede con solo una cobertura verificada. Abre el detalle.'), legs }];
        }).sort((a, b) => b.legs - a.legs || price(a.quote, b.quote));
        return result(matches.map(item => item.quote));
    }

    if (!current || publishedPercentage(current.plan.ambulatoryPct) === null || publishedPercentage(current.plan.hospitalPct) === null) {
        return { alternatives: [], goalResult: { goal, total: 0, status: 'no_coverage_baseline' } };
    }
    const stronger = eligible.flatMap(quote => {
        const evidence = comparePublishedCoverage(current.plan, quote.plan);
        if (evidence.status !== 'same_basis' || !evidence.ambulatory || !evidence.hospital) return [];
        const amb = evidence.ambulatory.points, hospital = evidence.hospital.points;
        if (amb < 0 || hospital < 0 || amb + hospital <= 0) return [];
        return [{ quote: reason(quote, 'Sube al menos un porcentaje publicado sin bajar el otro, en la misma modalidad y corte.'), gain: amb + hospital }];
    }).sort((a, b) => b.gain - a.gain || price(a.quote, b.quote));
    return result(stronger.map(item => item.quote));
}
