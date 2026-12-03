import type { HealthAdvice, HealthCareMode, HealthPlanQuote } from "@/lib/types/health";

const missing = "Sin datos";
const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
const decimal = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 });
const monthYear = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
const modes: Record<HealthCareMode, string> = {
    preferente: "Red preferente",
    libre_eleccion: "Libre elección",
    cerrado: "Plan cerrado",
};
const rows = [
    "Valor mensual",
    "Modalidad",
    "Cobertura ambulatoria informada",
    "Cobertura hospitalaria informada",
    "Tope anual por beneficiario",
    "Período del plan",
];

function period(value: string | null | undefined) {
    if (!value || !/^\d{4}(0[1-9]|1[0-2])$/.test(value)) return missing;
    return monthYear.format(new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(4)) - 1, 1)));
}

function percentage(value: number | null) {
    return value == null || !Number.isFinite(value) ? missing : `${decimal.format(value)} %`;
}

type Column = {
    key: string;
    heading: string;
    title?: string;
    code?: string;
    cells: string[];
};

function planColumn(quote: HealthPlanQuote, heading: string, reportedClp?: number | null): Column {
    const plan = quote.plan;
    return {
        key: `${heading}-${plan.isapreCode}-${plan.code}`,
        heading,
        title: `${plan.isapreName} · ${plan.name}`,
        code: plan.code,
        cells: [
            reportedClp == null
                ? `${clp.format(quote.monthlyClp)} · ${decimal.format(quote.monthlyUf)} UF · estimado`
                : `${clp.format(reportedClp)} · informado por ti`,
            modes[plan.careMode] ?? missing,
            percentage(plan.ambulatoryPct),
            percentage(plan.hospitalPct),
            plan.annualCapUf == null || !Number.isFinite(plan.annualCapUf) ? missing : `${decimal.format(plan.annualCapUf)} UF`,
            period(plan.period),
        ],
    };
}

export function HealthComparisonTable({ advice }: { advice: HealthAdvice }) {
    const reported = advice.currentReportedMonthlyClp;
    const columns: Column[] = [];
    if (advice.current) {
        columns.push(planColumn(advice.current, "Tu plan actual", reported));
    } else if (reported != null) {
        columns.push({
            key: "reported",
            heading: "Tu costo actual",
            cells: [`${clp.format(reported)} · informado por ti`, missing, missing, missing, missing, missing],
        });
    }
    columns.push(...advice.alternatives.map((quote, index) => planColumn(quote, `Alternativa ${index + 1}`)));
    columns.push({
        key: "fonasa",
        heading: "Fonasa",
        title: `Tramo ${advice.fonasa.tramo}`,
        cells: [`${clp.format(advice.fonasa.monthlyClp)} · aporte calculado`, "Sistema público", "No comparable", "No comparable", "No aplica", "No aplica"],
    });

    return (
        <section className="min-w-0 space-y-3 rounded-2xl border p-4 sm:p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }} aria-labelledby="health-comparison-title">
            <h3 id="health-comparison-title" className="font-semibold cc-text-primary">Compara lado a lado</h3>
            <p id="health-comparison-notes" className="text-sm cc-text-secondary">
                Catálogo de la Superintendencia de Salud: {period(advice.dataPeriod)}. Los montos estimados no son cotizaciones. Los porcentajes publicados no garantizan atención en una clínica ni equivalencia de cobertura: confirma la red, beneficios y topes con la isapre.
            </p>
            <p className="text-xs cc-text-secondary">En pantallas pequeñas, desplaza la tabla hacia los lados para ver todas las opciones.</p>
            <div
                className="max-w-full overflow-x-auto rounded-lg border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ borderColor: "var(--cc-line)", outlineColor: "var(--cc-copper)" }}
                role="region"
                aria-labelledby="health-comparison-title"
                tabIndex={0}
            >
                <table className="w-full border-separate border-spacing-0 text-left text-sm cc-text-primary" aria-describedby="health-comparison-notes">
                    <caption className="sr-only">Costo mensual y cobertura publicada para las opciones de salud</caption>
                    <thead>
                        <tr>
                            <th scope="col" className="sticky left-0 z-10 min-w-28 border-b p-2 align-top sm:min-w-40 sm:p-3" style={{ background: "var(--cc-paper-warm)", borderColor: "var(--cc-line)" }}>Qué comparar</th>
                            {columns.map(column => (
                                <th key={column.key} scope="col" className="min-w-40 border-b p-2 align-top sm:min-w-44 sm:p-3" style={{ background: "var(--cc-paper-warm)", borderColor: "var(--cc-line)" }}>
                                    {column.heading}
                                    {column.title && <span className="mt-1 block break-words font-normal cc-text-secondary">{column.title}</span>}
                                    {column.code && <span className="mt-1 block break-all font-mono text-xs font-normal cc-text-secondary">{column.code}</span>}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((label, index) => (
                            <tr key={label}>
                                <th scope="row" className="sticky left-0 z-10 border-b p-2 text-xs align-top sm:p-3 sm:text-sm" style={{ background: "var(--cc-paper)", borderColor: "var(--cc-line)" }}>{label}</th>
                                {columns.map(column => <td key={column.key} className="border-b p-2 align-top sm:p-3" style={{ borderColor: "var(--cc-line)" }}>{column.cells[index]}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
