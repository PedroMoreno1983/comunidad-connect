import { comparePublishedCoverage, coverageComparisonBlockCopy } from "@/lib/health/coverageComparison";
import { CARE_MODE_INFO } from "@/lib/health/rules";
import type { HealthPlan, HealthPublishedCoverageDelta } from "@/lib/types/health";

const month = new Intl.DateTimeFormat("es-CL", { month: "short", year: "numeric", timeZone: "UTC" });
const number = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 });

function coveragePointCopy(delta: HealthPublishedCoverageDelta | null) {
    if (!delta) return "No comparable: falta un porcentaje válido.";
    return `${number.format(delta.current)} % → ${number.format(delta.candidate)} % (${delta.points > 0 ? "+" : ""}${number.format(delta.points)} pp)`;
}

function capValue(plan: HealthPlan) {
    return plan.annualCapUf !== null && Number.isFinite(plan.annualCapUf) && plan.annualCapUf >= 0
        ? `${number.format(plan.annualCapUf)} UF` : "sin dato en UF";
}

function catalogPeriod(value: string) {
    if (!/^\d{4}(0[1-9]|1[0-2])$/.test(value)) return "sin fecha";
    return month.format(new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-01T00:00:00Z`));
}

function documentedRestrictions(plan: HealthPlan) {
    return [...(plan.restrictsBirth ? ["parto con cobertura reducida"] : []), ...plan.restrictedServices].join(", ");
}

export function HealthCoverageChange({ current, candidate }: { current: HealthPlan | null; candidate: HealthPlan }) {
    const result = comparePublishedCoverage(current, candidate);
    const currentRestrictions = current && documentedRestrictions(current);
    const candidateRestrictions = documentedRestrictions(candidate);
    return (
        <div className="space-y-2 rounded-lg border p-3" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
            <p className="text-sm font-semibold cc-text-primary">Qué cambia frente a tu plan</p>
            {result.status !== "same_basis" ? (
                <div>
                    {current && result.status === "different_mode" && <p className="text-sm font-medium cc-text-primary">
                        {CARE_MODE_INFO[current.careMode].label} → {CARE_MODE_INFO[candidate.careMode].label}
                    </p>}
                    {current && result.status === "different_period" && <p className="text-sm font-medium cc-text-primary">
                        {catalogPeriod(current.period)} → {catalogPeriod(candidate.period)}
                    </p>}
                    <p className="text-sm cc-text-secondary">{coverageComparisonBlockCopy(result.status)}</p>
                </div>
            ) : (
                <dl className="grid gap-1.5 text-sm">
                    <div>
                        <dt className="text-xs cc-text-secondary">Ambulatoria publicada (actual → alternativa)</dt>
                        <dd className="font-medium cc-text-primary">{coveragePointCopy(result.ambulatory)}</dd>
                    </div>
                    <div>
                        <dt className="text-xs cc-text-secondary">Hospitalaria publicada (actual → alternativa)</dt>
                        <dd className="font-medium cc-text-primary">{coveragePointCopy(result.hospital)}</dd>
                    </div>
                </dl>
            )}
            {result.status === "same_basis" && (result.ambulatory || result.hospital) && (
                <p className="text-xs cc-text-secondary">pp = puntos porcentuales. La misma modalidad no implica la misma clínica, arancel ni copago.</p>
            )}
            <p className="text-xs cc-text-secondary">
                <strong>Tope anual publicado por persona:</strong> {current && `actual: ${capValue(current)} · `}alternativa: {capValue(candidate)}.
                {" "}No es un límite de lo que pagarías de tu bolsillo; confirma topes por prestación.
            </p>
            <p className="text-xs cc-text-secondary">
                <strong>Restricciones informadas:</strong> {current && `actual: ${currentRestrictions || "sin detalle informado"} · `}alternativa: {candidateRestrictions || "sin detalle informado"}.
                {" "}Esto no descarta otras exclusiones del contrato.
            </p>
        </div>
    );
}
