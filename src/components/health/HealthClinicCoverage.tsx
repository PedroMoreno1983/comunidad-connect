"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { HEALTH_CLINIC_EVIDENCE_STATS, HEALTH_VERIFIED_CLINICS, healthClinicEvidenceFor, healthClinicLabel, readHealthClinicSelection } from "@/lib/health/clinicCoverage";
import { publishedPercentage } from "@/lib/health/coverageComparison";
import { isapreInfo } from "@/lib/health/rules";
import type { HealthClinicCoverageEvidence, HealthClinicSelection } from "@/lib/types/health";

const border = { borderColor: "var(--cc-line)" };
const periodName = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
const date = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const decimal = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 });
const initialRows = 5;

function rate(value: number | null) {
    const pct = publishedPercentage(value);
    return pct === null ? "No verificado" : `${decimal.format(pct)} %`;
}

function hospitalRate(evidence: HealthClinicCoverageEvidence) {
    return evidence.hospitalPartialPct === undefined
        ? rate(evidence.hospitalAndMajorOutpatientPct)
        : `${rate(evidence.hospitalPartialPct)} en algunas prestaciones`;
}

export function HealthClinicCoverageDetail({ evidence }: { evidence: HealthClinicCoverageEvidence | null }) {
    if (!evidence) return <p className="text-sm cc-text-secondary"><strong>No verificado.</strong> No tenemos una ficha que confirme esta clínica para esta opción. No significa que esté excluida.</p>;
    const period = evidence.catalogPeriod;
    const periodDate = new Date(`${period.slice(0, 4)}-${period.slice(4)}-01T00:00:00Z`);
    const insurer = isapreInfo(evidence.isapreCode)?.name ?? "la isapre";
    return (
        <div className="space-y-2 text-sm cc-text-secondary">
            <p className="font-semibold cc-text-primary">{evidence.careMode === "preferente" ? "Cobertura preferente publicada" : "Cobertura publicada para esta sede"}</p>
            <dl className="space-y-1">
                <div>
                    <dt className="text-xs">{evidence.hospitalOnly ? "Hospitalización" : "Hospitalización y cirugía mayor ambulatoria"}</dt>
                    <dd className="font-semibold cc-text-primary">{hospitalRate(evidence)}</dd>
                </div>
                <div>
                    <dt className="text-xs">Atenciones ambulatorias del plan</dt>
                    <dd className="font-semibold cc-text-primary">{rate(evidence.outpatientPct)}</dd>
                </div>
                <div>
                    <dt className="text-xs">Urgencia</dt>
                    <dd>No verificado</dd>
                </div>
            </dl>
            {evidence.conditions?.length ? <div>
                <p className="text-xs font-semibold">Condiciones</p>
                <ul className="list-disc space-y-1 pl-4 text-xs">{evidence.conditions.map(note => <li key={note}>{note}</li>)}</ul>
            </div> : null}
            {evidence.limits?.length ? <div>
                <p className="text-xs font-semibold">Algunos topes por prestación</p>
                <ul className="list-disc space-y-1 pl-4 text-xs">{evidence.limits.map(note => <li key={note}>{note}</li>)}</ul>
            </div> : <p className="text-xs">No mostramos un tope único: revisa el tope de tu prestación en la ficha.</p>}
            <p className="text-xs">El porcentaje no indica cuánto pagarás. Confirma la prestación, el profesional y la sede con tu isapre.</p>
            <p className="text-xs">Código {evidence.planCode} · Catálogo: {periodName.format(periodDate)}. Ficha revisada el {date.format(new Date(`${evidence.reviewedOn}T00:00:00Z`))}.</p>
            <a href={evidence.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 text-xs underline cc-text-primary"
                aria-label={`${evidence.externalCopy ? 'Copia externa' : 'Ficha oficial'} de ${insurer}, plan ${evidence.planCode}, página ${evidence.sourcePage}`}>
                Ver {evidence.externalCopy ? "copia externa" : "ficha oficial"} · pág. {evidence.sourcePage} <ExternalLink aria-hidden="true" className="h-3 w-3" />
            </a>
            {evidence.conditionsUrl && <a href={evidence.conditionsUrl} target="_blank" rel="noopener noreferrer" className="block text-xs underline cc-text-primary">Ver notas de la red en la ficha</a>}
        </div>
    );
}

function ClinicPlans({ selection }: { selection: HealthClinicSelection }) {
    const [limit, setLimit] = useState(initialRows);
    const entries = healthClinicEvidenceFor(selection);
    if (selection === "other") return <p role="status" className="text-sm cc-text-secondary"><strong>No verificado.</strong> Si tu sede no aparece, aún no tenemos su ficha revisada. No significa que no tenga cobertura.</p>;
    if (!entries.length) return null;

    return (
        <div className="space-y-2">
            <p role="status" className="text-sm font-semibold cc-text-primary">{entries.length === 1 ? "1 plan documentado" : `${entries.length} planes documentados`} para {healthClinicLabel(selection)}.</p>
            <p className="text-xs cc-text-secondary">Mostramos la última ficha revisada de cada plan. Los períodos pueden variar. Las copias externas son referenciales y no intervienen en el cálculo de ahorro. Confirma si el plan sigue disponible para contratar.</p>
            <ol className="space-y-2">
                {entries.slice(0, limit).map(entry => (
                    <li key={`${entry.isapreCode}:${entry.planCode}:${entry.catalogPeriod}:${entry.careMode}`} className="min-w-0 rounded-xl border p-3" style={border}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                                <p className="text-xs cc-text-tertiary">{isapreInfo(entry.isapreCode)?.name}</p>
                                <h3 className="break-words text-sm font-semibold cc-text-primary">{entry.planName}</h3>
                                <p className="text-xs cc-text-secondary">Corte {entry.catalogPeriod.slice(4)}/{entry.catalogPeriod.slice(0,4)} · {entry.planCode}{entry.externalCopy && " · Copia externa de CotizadorSalud"}</p>
                            </div>
                            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm cc-text-primary">
                                <div><dt className="text-xs cc-text-secondary">Hospitalización</dt><dd className="font-semibold">{hospitalRate(entry)}</dd></div>
                                <div><dt className="text-xs cc-text-secondary">Ambulatoria</dt><dd className="font-semibold">{rate(entry.outpatientPct)}</dd></div>
                            </dl>
                        </div>
                        <details className="mt-1">
                            <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm underline cc-text-primary" aria-label={`Ver detalle de ${entry.planName}`}>Ver detalle</summary>
                            <div className="border-t pt-3" style={border}><HealthClinicCoverageDetail evidence={entry} /></div>
                        </details>
                    </li>
                ))}
            </ol>
            {limit < entries.length && <button type="button" className="min-h-11 text-sm font-medium underline cc-text-primary" onClick={() => setLimit(n => n + initialRows)}>Ver más planes</button>}
        </div>
    );
}

export function HealthClinicPicker({ selection, onSelect }: { selection: HealthClinicSelection; onSelect: (value: HealthClinicSelection) => void }) {
    const stats = HEALTH_CLINIC_EVIDENCE_STATS;
    return (
        <section id="health-clinic-picker" aria-labelledby="health-clinic-title" className="scroll-mt-6 space-y-3 rounded-2xl border p-4 sm:p-5" style={{ ...border, background: "var(--cc-paper)" }}>
            <div>
                <h2 id="health-clinic-title" className="text-xl font-semibold cc-text-primary">¿En qué clínica te quieres atender?</h2>
                <p className="mt-1 text-sm cc-text-secondary">Elige la sede y ve cómo cubren los planes con ficha comprobada. No necesitas ingresar datos personales.</p>
            </div>
            <label className="block max-w-md space-y-1 text-sm font-medium cc-text-primary">
                <span>Nombre de la clínica o sede</span>
                <select value={selection} onChange={event => onSelect(readHealthClinicSelection(event.target.value))}
                    className="block min-h-11 w-full rounded-lg border px-3 text-sm" style={{ ...border, background: "var(--cc-paper-warm)" }}>
                    <option value="">Selecciona una clínica o sede</option>
                    {HEALTH_VERIFIED_CLINICS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    <option value="other">Mi clínica no aparece</option>
                </select>
            </label>
            {!selection && <p className="text-xs cc-text-tertiary">Fichas revisadas, incluidas copias externas: {stats.plans} planes de {stats.insurers} {stats.insurers === 1 ? "isapre" : "isapres"}, en {stats.branches} clínicas o sedes.</p>}
            <ClinicPlans key={selection} selection={selection} />
        </section>
    );
}
