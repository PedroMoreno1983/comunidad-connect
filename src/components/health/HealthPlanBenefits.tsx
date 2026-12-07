import { healthBenefitRows } from "@/lib/health/benefits";
import type { HealthPlan } from "@/lib/types/health";

const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 });

/** Cuánto devuelve el plan por atención en libre elección: porcentaje y tope publicados. */
export function HealthPlanBenefits({ plan, ufValue }: { plan: HealthPlan | null; ufValue: number }) {
    const rows = healthBenefitRows(plan, ufValue);
    if (!plan || rows.length === 0) return null;
    return (
        <details className="rounded-lg border p-2" style={{ borderColor: "var(--cc-line)" }}>
            <summary className="cursor-pointer text-sm font-medium cc-text-primary">¿Cuánto te devuelve por atención?</summary>
            <dl className="mt-2 grid gap-1.5 text-sm">
                {rows.map(row => (
                    <div key={row.key}>
                        <dt className="text-xs cc-text-secondary">{row.label}</dt>
                        <dd className="cc-text-primary">
                            {number.format(row.pct)} %
                            {row.cap === "known" && row.capClp !== null && <> hasta <strong>{clp.format(row.capClp)}</strong></>}
                            {row.cap === "none" && " sin tope"}
                            {row.cap === "unknown" && ", con un tope que no pudimos calcular"}
                        </dd>
                    </div>
                ))}
            </dl>
            <p className="mt-2 text-xs cc-text-secondary">
                Libre elección, según el archivo de coberturas y el arancel de la isapre que publica la Superintendencia de Salud. Es lo máximo que devuelve el plan por cada atención; lo que pagues depende del precio de la clínica.
                {plan.careMode !== "libre_eleccion" && " En la red preferente del plan la bonificación puede ser mayor."}
                {" "}Topes en UF al valor de hoy.
            </p>
        </details>
    );
}
