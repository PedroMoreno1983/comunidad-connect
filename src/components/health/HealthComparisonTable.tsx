"use client";

import { HealthClinicCoverageDetail } from "./HealthClinicCoverage";
import { HealthCoverageChange } from "./HealthCoverageChange";
import { HealthPlanBenefits } from "./HealthPlanBenefits";
import { useState } from "react";
import { healthAnnualCost, parseAnnualCopaysClp } from "@/lib/health/annualCosts";
import { healthClinicLabel, matchHealthClinicCoverage, matchMarketClinicSheet } from "@/lib/health/clinicCoverage";
import { healthMonthlyPriceDelta, type HealthReportedCoverage } from "@/lib/health/currentPlan";
import { comparePublishedCoverage, publishedPercentage } from "@/lib/health/coverageComparison";
import { isapreInfo } from "@/lib/health/rules";
import type { HealthAdvice, HealthAnnualScenario, HealthCareMode, HealthClinicSelection, HealthCurrentSituation, HealthPlanQuote } from "@/lib/types/health";

const missing = "Sin datos";
const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
const decimal = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 });
const monthYear = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
const modes: Record<HealthCareMode, string> = {
    preferente: "Red preferente",
    libre_eleccion: "Libre elección",
    cerrado: "Plan cerrado",
};
const scenarios = [
    { key: "low", label: "Año de poco uso", description: "Ejemplo: dos consultas de rutina y un examen." },
    { key: "higher", label: "Año de mayor uso", description: "Ejemplo: varias consultas, más exámenes y una hospitalización." },
] as const;
const rows = [
    "Valor mensual",
    "Modalidad",
    "Cobertura ambulatoria informada",
    "Cobertura hospitalaria informada",
    "Tope anual por beneficiario",
    "Red del plan (dato general)",
    "Restricciones informadas",
    "Período del plan",
];
const border = { borderColor: "var(--cc-line)" };

function period(value: string | null | undefined) {
    if (!value || !/^\d{4}(0[1-9]|1[0-2])$/.test(value)) return missing;
    return monthYear.format(new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(4)) - 1, 1)));
}

function percentage(value: number | null) {
    const pct = publishedPercentage(value);
    return pct === null ? missing : `${decimal.format(pct)} %`;
}

function planOption(quote: HealthPlanQuote, heading: string, reportedClp?: number | null) {
    const plan = quote.plan;
    const restrictions = [
        ...(plan.restrictsBirth ? ["Parto con cobertura reducida"] : []),
        ...plan.restrictedServices,
    ];
    const outside = quote.outsideNetworkPct;
    return {
        key: `isapre-${plan.isapreCode}-${plan.code}`,
        heading,
        title: `${plan.isapreName} · ${plan.name}`,
        code: plan.code,
        plan,
        monthlyClp: reportedClp ?? quote.monthlyClp,
        source: reportedClp == null ? "estimación de catálogo" : "informado por ti",
        website: isapreInfo(plan.isapreCode)?.website,
        cells: [
            reportedClp == null
                ? `${clp.format(quote.monthlyClp)} · ${decimal.format(quote.monthlyUf)} UF · estimado`
                : `${clp.format(reportedClp)} · informado por ti`,
            modes[plan.careMode] ?? missing,
            percentage(plan.ambulatoryPct),
            percentage(plan.hospitalPct),
            plan.annualCapUf == null || !Number.isFinite(plan.annualCapUf) ? missing : `${decimal.format(plan.annualCapUf)} UF`,
            outside === null ? "Confirma la red y el prestador con la isapre" : `Hospitalización fuera de red: ${outside}% informado`,
            restrictions.length ? restrictions.join(" · ") : "Confirma las exclusiones del contrato",
            period(plan.period),
        ],
    };
}

function comparisonOptions(advice: HealthAdvice, situation: HealthCurrentSituation, manualCoverage: HealthReportedCoverage | null) {
    const fonasa = {
        key: "fonasa",
        heading: situation === "fonasa" ? "Tu cobertura actual" : "Fonasa",
        title: `Fonasa · tramo referencial ${advice.fonasa.tramo}`,
        code: "",
        plan: null,
        monthlyClp: advice.fonasa.monthlyClp,
        source: "aporte calculado",
        website: "https://www.fonasa.gob.cl",
        cells: [`${clp.format(advice.fonasa.monthlyClp)} · aporte calculado`, "Sistema público", "No comparable", "No comparable", "No aplica",
            "Clínica privada no verificada; consulta convenios", "El costo depende de la modalidad de atención", "No aplica"],
    };
    const reported = advice.currentReportedMonthlyClp ?? null;
    const manualValue = (value: number | null | undefined) => value == null ? missing : `${percentage(value)} · informado por ti`;
    const current = situation === "fonasa" ? fonasa : advice.current
        ? planOption(advice.current, "Tu plan actual", reported)
        : situation === "isapre" ? {
            key: "reported",
            heading: "Tu plan actual",
            title: manualCoverage ? "Datos de mi cartola" : "Plan sin identificar",
            code: "",
            plan: null,
            monthlyClp: reported,
            source: "informado por ti",
            website: undefined,
            cells: [
                reported === null ? missing : `${clp.format(reported)} · informado por ti`, missing,
                manualValue(manualCoverage?.ambulatoryPct), manualValue(manualCoverage?.hospitalPct), missing,
                "Clínica no verificada", missing, missing,
            ],
        } : null;
    return [
        ...(current ? [current] : []),
        ...advice.alternatives.map((quote, index) => planOption(quote, `Alternativa ${index + 1}`)),
        ...(situation === "fonasa" || advice.goalResult ? [] : [fonasa]),
    ];
}

export function HealthComparisonTable({ advice, situation, clinic, manualCoverage = null }: { advice: HealthAdvice; situation: HealthCurrentSituation; clinic: HealthClinicSelection; manualCoverage?: HealthReportedCoverage | null }) {
    const [scenario, setScenario] = useState<HealthAnnualScenario>("low");
    const [copaysByScenario, setCopays] = useState({ low: {}, higher: {} } as Record<HealthAnnualScenario, Record<string, string>>);
    const columns = comparisonOptions(advice, situation, manualCoverage);
    const clinicLabel = healthClinicLabel(clinic);
    const scenarioInfo = scenario === "low" ? scenarios[0] : scenarios[1];
    const baseline = situation === "none" ? null : columns[0];
    const baselineCost = baseline ? healthAnnualCost(baseline.monthlyClp, copaysByScenario[scenario][baseline.key] ?? "") : null;

    return (
        <section className="min-w-0 space-y-4 rounded-2xl border p-4 sm:p-5" style={{ ...border, background: "var(--cc-paper)" }} aria-labelledby="health-comparison-title">
            <h3 id="health-comparison-title" className="text-xl font-semibold cc-text-primary">Compara lado a lado</h3>
            <p id="health-comparison-notes" className="text-sm cc-text-secondary">
                <a className="underline" href={advice.sources[0]?.url} target="_blank" rel="noopener noreferrer">Catálogo de la Superintendencia de Salud</a>: {period(advice.dataPeriod)}.
                {" "}UF del {advice.ufDate}. Los montos estimados no son cotizaciones ni garantizan equivalencia de cobertura.
            </p>

            {manualCoverage && <p className="text-sm cc-text-secondary"><strong>Datos informados por ti.</strong> Los porcentajes de tu cartola no se verificaron. La modalidad, la clínica, las prestaciones y los topes pueden ser distintos. No calculamos una mejora de cobertura ni copagos a partir de ellos.</p>}
            <section aria-label="Resumen de costo mensual" className="space-y-2">
                <h4 className="font-semibold cc-text-primary">Tu plan y las alternativas en un vistazo</h4>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {columns.map(column => {
                        const delta = baseline && column.key !== baseline.key ? healthMonthlyPriceDelta(baseline.monthlyClp, column.monthlyClp) : null;
                        const evidence = advice.goalResult?.goal === "clinic" ? matchHealthClinicCoverage(clinic, column.plan) : null;
                        const change = advice.goalResult?.goal === "coverage" && column.plan && column.key !== baseline?.key
                            ? comparePublishedCoverage(advice.current?.plan ?? null, column.plan) : null;
                        const details = change?.status === "same_basis" ? [
                            ...(change.hospital && change.hospital.points > 0 ? [`+${decimal.format(change.hospital.points)} pp en hospitalaria`] : []),
                            ...(change.ambulatory && change.ambulatory.points > 0 ? [`+${decimal.format(change.ambulatory.points)} pp en ambulatoria`] : []),
                        ] : [];
                        return <article key={column.key} className="min-w-0 rounded-xl border p-3" style={{ ...border, background: "var(--cc-paper-warm)" }}>
                            <p className="text-xs cc-text-secondary">{column.heading}</p>
                            <h5 className="break-words text-sm font-semibold cc-text-primary">{column.title}</h5>
                            <p className="mt-1 text-lg font-semibold cc-text-primary">
                                {column.monthlyClp === null ? "Monto no informado" : `${clp.format(column.monthlyClp)} al mes`}
                            </p>
                            {column.monthlyClp !== null && <p className="text-xs cc-text-secondary">{column.source}</p>}
                            {delta !== null && <p className="mt-1 text-sm font-medium cc-text-primary">
                                {delta === 0 ? "Mismo monto mensual que hoy"
                                    : `${clp.format(Math.abs(delta))} ${delta < 0 ? "menos" : "más"} al mes que hoy`}
                            </p>}
                            {evidence && <p className="mt-1 text-xs cc-text-secondary">
                                Sede: hospitalaria {evidence.hospitalPartialPct !== undefined ? `${percentage(evidence.hospitalPartialPct)} en algunas prestaciones` : evidence.hospitalAndMajorOutpatientPct === null ? "no verificada" : percentage(evidence.hospitalAndMajorOutpatientPct)}
                                {" · "}ambulatoria {evidence.outpatientPct === null ? "no verificada" : percentage(evidence.outpatientPct)}.
                            </p>}
                            {manualCoverage && (column.key === "reported" || column.plan) && (
                                <dl className="mt-2 space-y-1 text-xs cc-text-secondary">
                                    <div><dt className="inline">Ambulatoria: </dt><dd className="inline">{column.cells[2]}</dd></div>
                                    <div><dt className="inline">Hospitalaria: </dt><dd className="inline">{column.cells[3]}</dd></div>
                                </dl>
                            )}
                            {details.length > 0 && <p className="mt-1 text-xs cc-text-secondary">{details.join(" · ")} (puntos porcentuales).</p>}
                        </article>;
                    })}
                </div>
                <p className="text-xs cc-text-secondary">Diferencia en el valor mensual, antes de copagos. No significa que cubran lo mismo ni que cambie en ese monto tu liquidación.</p>
            </section>

            <p className="text-sm cc-text-secondary">
                {clinicLabel ? <>Clínica seleccionada: <strong>{clinicLabel}</strong>. <a className="underline" href="#health-clinic-picker">Cambiar clínica</a></>
                    : <a className="underline" href="#health-clinic-picker">Elige una clínica para revisar los planes con una ficha verificada</a>}
            </p>

            <div className="rounded-xl border p-3 sm:p-4" style={{ ...border, background: "var(--cc-paper-warm)" }}>
                <h4 className="font-semibold cc-text-primary">¿Cuánto podría costar en un año?</h4>
                <p className="mt-1 text-sm cc-text-secondary">
                    Proyectamos 12 meses al valor de hoy, sin anticipar cambios en UF, renta ni precio. Para estimar el total, suma lo que pagarías de tu bolsillo por las mismas atenciones en cada opción. Usa bonos, cartolas o cotizaciones; no calculamos copagos a partir de porcentajes.
                </p>
                <p className="mt-1 text-xs cc-text-secondary">
                    La diferencia no equivale a un ahorro en tu liquidación. Un valor bajo el 7% no implica excedentes; el monto de la cotización y el mínimo contractual deben confirmarse.
                    Los copagos que escribas se calculan en este navegador y no se guardan.
                </p>
                <fieldset className="mt-3">
                    <legend className="sr-only">Escenario anual</legend>
                    <div className="flex flex-wrap gap-2">
                        {scenarios.map(item => (
                            <label key={item.key} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm cc-text-primary"
                                style={{ borderColor: scenario === item.key ? "var(--cc-brand-500)" : "var(--cc-line)" }}>
                                <input type="radio" name="health-annual-scenario" checked={scenario === item.key} onChange={() => setScenario(item.key)} />
                                {item.label}
                            </label>
                        ))}
                    </div>
                </fieldset>
                <p className="mt-2 text-sm cc-text-secondary">{scenarioInfo.description} Usa tus propias cifras; si no las sabes, deja el campo vacío. Ingresa 0 solo si confirmaste que no habrá copagos.</p>
            </div>

            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {columns.map(column => {
                    const copays = copaysByScenario[scenario][column.key] ?? "";
                    const { fixedClp, totalClp } = healthAnnualCost(column.monthlyClp, copays);
                    const delta = baseline && column.key !== baseline.key && totalClp !== null && baselineCost?.totalClp != null
                        ? totalClp - baselineCost.totalClp : null;
                    const invalid = copays.trim() !== "" && parseAnnualCopaysClp(copays) === null;
                    return (
                        <article key={column.key} className="min-w-0 space-y-2 rounded-xl border p-3 sm:p-4" style={border}>
                            <p className="text-xs font-semibold uppercase cc-text-secondary">{column.heading}</p>
                            <h4 className="break-words font-semibold cc-text-primary">{column.title}</h4>
                            {clinicLabel && <div className="space-y-1 rounded-lg border p-3" style={border}>
                                <p className="text-xs font-semibold cc-text-primary">{clinicLabel}</p>
                                <HealthClinicCoverageDetail evidence={matchMarketClinicSheet(clinic, column.plan)} />
                            </div>}
                            {column.plan && situation === "isapre" && !manualCoverage && column.key !== baseline?.key && (
                                <HealthCoverageChange current={advice.current?.plan ?? null} candidate={column.plan} />
                            )}
                            {column.plan && <HealthPlanBenefits plan={column.plan} ufValue={advice.ufValue} />}
                            {baseline && column.key !== baseline.key && (situation === "fonasa" || column.key === "fonasa") && (
                                <p className="text-sm cc-text-secondary">Fonasa e isapre no se comparan por porcentajes. Revisa la modalidad de atención y confirma dónde te puedes atender.</p>
                            )}
                            <p className="text-sm cc-text-secondary">
                                {fixedClp === null ? "Falta el valor mensual" : `${clp.format(fixedClp)} al año sin copagos · ${column.source}`}
                            </p>
                            <label className="block space-y-1 text-sm cc-text-secondary">
                                Copagos de todo el año ($)
                                <span className="sr-only"> · {column.heading} · {scenarioInfo.label}</span>
                                <input type="text" inputMode="numeric" maxLength={11} value={copays}
                                    aria-invalid={invalid} autoComplete="off" placeholder="Ej: 120.000"
                                    className="block min-h-11 w-full rounded-lg border px-3 cc-text-primary"
                                    style={{ ...border, background: "var(--cc-paper-warm)" }}
                                    onChange={event => {
                                        const value = event.target.value;
                                        setCopays(previous => ({ ...previous, [scenario]: { ...previous[scenario], [column.key]: value } }));
                                    }} />
                            </label>
                            <p aria-live="polite" className="text-sm font-semibold cc-text-primary">
                                {invalid ? "Usa pesos enteros, sin signo ni decimales."
                                    : totalClp === null ? "Total no estimable aún" : `${clp.format(totalClp)} total anual estimado`}
                            </p>
                            {delta !== null && <p className="text-sm cc-text-secondary">
                                {delta === 0 ? "Mismo costo anual estimado que tu cobertura actual" : `${clp.format(Math.abs(delta))} ${delta < 0 ? "menos" : "más"} que tu cobertura actual en este escenario`}
                                {". No implica la misma cobertura."}
                            </p>}
                            {column.website && <a href={column.website} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm underline cc-text-secondary">Confirma red y topes con {column.key === "fonasa" ? "Fonasa" : "la isapre"}</a>}
                            <details className="rounded-lg border p-2 lg:hidden" style={border}>
                                <summary className="cursor-pointer text-sm font-medium cc-text-primary">Ver cobertura, red y topes</summary>
                                <dl className="mt-2 grid gap-2 text-sm">
                                    {rows.map((label, index) => (
                                        <div key={label}>
                                            <dt className="text-xs cc-text-secondary">{label}</dt>
                                            <dd className="break-words cc-text-primary">{column.cells[index]}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </details>
                        </article>
                    );
                })}
            </div>
            <div
                className="hidden max-w-full overflow-x-auto rounded-lg border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 lg:block"
                style={{ ...border, outlineColor: "var(--cc-copper)" }}
                role="region"
                aria-labelledby="health-comparison-title"
                tabIndex={0}
            >
                <table className="w-full border-separate border-spacing-0 text-left text-sm cc-text-primary" aria-describedby="health-comparison-notes">
                    <caption className="sr-only">Costo mensual y cobertura informada para las opciones de salud</caption>
                    <thead>
                        <tr>
                            <th scope="col" className="sticky left-0 z-10 min-w-36 border-b p-3 align-top" style={{ ...border, background: "var(--cc-paper-warm)" }}>Qué comparar</th>
                            {columns.map(column => (
                                <th key={column.key} scope="col" className="min-w-40 border-b p-3 align-top" style={{ ...border, background: "var(--cc-paper-warm)" }}>
                                    {column.heading}
                                    <span className="mt-1 block break-words font-normal cc-text-secondary">{column.title}</span>
                                    {column.code && <span className="mt-1 block break-all font-mono text-xs font-normal cc-text-secondary">{column.code}</span>}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((label, index) => (
                            <tr key={label}>
                                <th scope="row" className="sticky left-0 z-10 border-b p-3 align-top" style={{ ...border, background: "var(--cc-paper)" }}>{label}</th>
                                {columns.map(column => <td key={column.key} className="border-b p-3 align-top" style={border}>{column.cells[index]}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
