import { ExternalLink } from "lucide-react";
import { HEALTH_VERIFIED_CLINICS, healthClinicEvidenceFor, healthClinicLabel, readHealthClinicSelection } from "@/lib/health/clinicCoverage";
import { publishedPercentage } from "@/lib/health/coverageComparison";
import type { HealthClinicCoverageEvidence, HealthClinicSelection } from "@/lib/types/health";

const border = { borderColor: "var(--cc-line)" };
const periodName = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
const date = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const decimal = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 });

function rate(value: number | null) {
    const pct = publishedPercentage(value);
    return pct === null ? "No verificado" : `${decimal.format(pct)} %`;
}

export function HealthClinicCoverageDetail({ evidence }: { evidence: HealthClinicCoverageEvidence | null }) {
    if (!evidence) return <p className="text-sm cc-text-secondary"><strong>No verificado.</strong> No tenemos una ficha que confirme esta clínica para esta opción. No significa que esté excluida.</p>;
    const period = evidence.catalogPeriod;
    const periodDate = new Date(`${period.slice(0, 4)}-${period.slice(4)}-01T00:00:00Z`);
    return (
        <div className="space-y-2 text-sm cc-text-secondary">
            <p className="font-semibold cc-text-primary">Oferta preferente publicada</p>
            <dl className="space-y-1">
                <div>
                    <dt className="text-xs">Hospitalización y cirugía mayor ambulatoria</dt>
                    <dd className="font-semibold cc-text-primary">{rate(evidence.hospitalAndMajorOutpatientPct)}</dd>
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
            <p className="text-xs">Aplica con el equipo médico de la red y habitación individual para hospitalización, según la ficha. No es un copago: confirma si cubre tu prestación, sus topes y el profesional antes de atenderte.</p>
            <p className="text-xs">Catálogo: {periodName.format(periodDate)}. Ficha revisada el {date.format(new Date(`${evidence.reviewedOn}T00:00:00Z`))}.</p>
            <a href={evidence.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 text-xs underline cc-text-primary"
                aria-label={`Ficha oficial de Consalud, plan ${evidence.planCode}, página ${evidence.sourcePage}`}>
                Ficha oficial · pág. {evidence.sourcePage} <ExternalLink aria-hidden="true" className="h-3 w-3" />
            </a>
        </div>
    );
}

export function HealthClinicPicker({ selection, onSelect }: { selection: HealthClinicSelection; onSelect: (value: HealthClinicSelection) => void }) {
    const entries = healthClinicEvidenceFor(selection);
    return (
        <section id="health-clinic-picker" aria-labelledby="health-clinic-title" className="scroll-mt-6 space-y-3 rounded-2xl border p-4 sm:p-5" style={{ ...border, background: "var(--cc-paper)" }}>
            <h2 id="health-clinic-title" className="text-xl font-semibold cc-text-primary">Compara por clínica</h2>
            <p className="text-sm cc-text-secondary">Mira qué porcentaje figura en la ficha oficial de cada plan, sin completar el formulario. Por ahora tenemos fichas verificadas de tres planes Consalud en tres clínicas de Santiago.</p>
            <label className="block max-w-md space-y-1 text-sm font-medium cc-text-primary">
                Nombre de la clínica
                <select value={selection} onChange={event => onSelect(readHealthClinicSelection(event.target.value))}
                    className="block min-h-11 w-full rounded-lg border px-3 text-sm" style={{ ...border, background: "var(--cc-paper-warm)" }}>
                    <option value="">Selecciona una clínica</option>
                    {HEALTH_VERIFIED_CLINICS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    <option value="other">Otra clínica</option>
                </select>
            </label>
            {selection === "other" && <p role="status" className="text-sm cc-text-secondary"><strong>No verificado.</strong> Por ahora no tenemos fichas revisadas para otras clínicas. Confirma directamente con tu isapre.</p>}
            {entries.length > 0 && (
                <div className="space-y-2" key={selection}>
                    <p role="status" className="text-sm font-medium cc-text-primary">{entries.length} planes documentados para {healthClinicLabel(selection)}.</p>
                    <p className="text-xs cc-text-secondary">No es una lista de todos los planes ni confirma que estén disponibles para contratar hoy.</p>
                    <div className="grid min-w-0 gap-2 lg:grid-cols-3">
                        {entries.map(entry => (
                            <article key={entry.planCode} className="min-w-0 space-y-2 rounded-xl border p-3" style={border}>
                                <h3 className="font-semibold cc-text-primary">{entry.planName}</h3>
                                <p className="break-all font-mono text-xs cc-text-secondary">{entry.planCode}</p>
                                <HealthClinicCoverageDetail evidence={entry} />
                            </article>
                        ))}
                    </div>
                </div>
            )}
        </section>
    );
}
