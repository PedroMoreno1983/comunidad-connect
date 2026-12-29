"use client";

import { useEffect, useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { CocoQualityService } from "@/lib/api";
import type { CocoOutcomeCounts, CocoResolutionReport } from "@/lib/types";

const COLUMNS: Array<[keyof CocoOutcomeCounts, string]> = [
    ["total", "Consultas"], ["resolved", "Resueltas"], ["unconfirmed", "Sin confirmar"], ["partial", "A medias"], ["escalated", "Derivadas"],
];

function CountsRow({ name, counts, minPeople }: { name: string; counts: CocoOutcomeCounts | null; minPeople: number }) {
    return (
        <tr className="border-t" style={{ borderColor: "var(--cc-line)" }}>
            <th scope="row" className="px-4 py-2.5 text-left font-medium cc-text-primary">{name}</th>
            {counts
                ? COLUMNS.map(([key]) => <td key={key} className="px-4 py-2.5 text-right tabular-nums cc-text-secondary">{counts[key]}</td>)
                : <td colSpan={COLUMNS.length} className="px-4 py-2.5 text-right cc-text-secondary">Menos de {minPeople} personas</td>}
        </tr>
    );
}

/** Cuántas consultas resuelve CoCo (superadmin). En conjunto: sin textos ni nombres. */
export default function CocoResolutionPanel() {
    const [report, setReport] = useState<CocoResolutionReport | null>(null);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        CocoQualityService.getResolutionReport()
            .then(result => { if (active) setReport(result); })
            .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "No se pudo cargar la resolución de CoCo."); });
        return () => { active = false; };
    }, []);

    const overall = report?.overall;
    return (
        <section className="rounded-2xl border overflow-hidden" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
            <div className="p-6">
                <h2 className="flex items-center gap-2 text-xl font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>
                    <MessageCircleQuestion className="h-5 w-5" style={{ color: "var(--cc-copper)" }} />
                    Cuánto resuelve CoCo
                </h2>
                <p className="mt-1 text-sm cc-text-secondary">
                    Últimos {report?.days ?? 30} días, sin la comunidad demo. Una consulta cuenta como resuelta si CoCo completó la acción o la persona dijo que le sirvió.
                </p>
                {error && <p role="alert" className="mt-4 text-sm" style={{ color: "var(--cc-rose-text)" }}>{error}</p>}
                {report && !overall && (
                    <p className="mt-4 text-sm cc-text-secondary">Todavía hay menos de {report.minPeople} personas con consultas registradas. El porcentaje aparece desde ahí.</p>
                )}
                {report && overall && (
                    <dl className="mt-5 grid gap-4 sm:grid-cols-3">
                        <div><dt className="text-sm cc-text-secondary">Resueltas y confirmadas</dt><dd className="text-3xl font-semibold cc-text-primary">{overall.confirmedPct} %</dd></div>
                        <div><dt className="text-sm cc-text-secondary">Respondidas sin fallar ni derivar</dt><dd className="text-3xl font-semibold cc-text-primary">{overall.selfServedPct} %</dd></div>
                        <div><dt className="text-sm cc-text-secondary">Consultas</dt><dd className="text-3xl font-semibold cc-text-primary">{overall.total}<span className="ml-2 text-sm font-normal cc-text-secondary">de {overall.people} personas</span></dd></div>
                    </dl>
                )}
                {report?.truncated && <p className="mt-3 text-xs cc-text-secondary">Hay más consultas de las que se pueden calcular de una vez: se muestran las más recientes.</p>}
            </div>
            {report && overall && (
                <div className="overflow-x-auto border-t" style={{ borderColor: "var(--cc-line)" }}>
                    <table className="w-full min-w-[640px] text-sm">
                        <thead>
                            <tr>
                                <th scope="col" className="px-4 py-2.5 text-left font-medium cc-text-secondary">Grupo</th>
                                {COLUMNS.map(([key, label]) => <th key={key} scope="col" className="px-4 py-2.5 text-right font-medium cc-text-secondary">{label}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            <CountsRow name="Solo residentes" counts={report.residents} minPeople={report.minPeople} />
                            {report.communities.map(row => <CountsRow key={row.id} name={row.name} counts={row.counts} minPeople={report.minPeople} />)}
                            {report.topics.map(row => <CountsRow key={row.topic} name={`Tema: ${row.label}`} counts={row.counts} minPeople={report.minPeople} />)}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
