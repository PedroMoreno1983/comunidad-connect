"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { healthClinicLabel, matchMarketClinicSheet } from "@/lib/health/clinicCoverage";
import {
    HEALTH_MARKET_REGIONS, HEALTH_MARKET_INSURERS, HEALTH_MARKET_SOURCE,
    type HealthMarketResponse, type HealthMarketPlan,
} from "@/lib/health/market";
import { CARE_MODE_INFO } from "@/lib/health/rules";
import type { HealthClinicSelection } from "@/lib/types/health";
import { HealthClinicCoverageDetail } from "./HealthClinicCoverage";

const panel = { borderColor: "var(--cc-line)", background: "var(--cc-paper)" };
const control = { borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" };
const controlClass = "block min-h-11 w-full rounded-lg border px-3 text-sm";
const format = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const month = new Intl.DateTimeFormat("es-CL", { year: "numeric", month: "long", timeZone: "UTC" });
const initialFilters = { clinic: "", q: "", insurer: "", region: "", mode: "" };

function basePrice(plan: HealthMarketPlan) {
    if (plan.priceUnit === "7%") return "Modalidad al 7 %";
    if (plan.basePrice === null || plan.priceUnit === "Otra") return "No informado";
    return plan.priceUnit === "UF" ? `${format.format(plan.basePrice)} UF` : `$${format.format(plan.basePrice)}`;
}

export function HealthMarketCatalog({ clinic, onUseAsCurrent }: {
    clinic: HealthClinicSelection;
    onUseAsCurrent: (plan: HealthMarketPlan) => void;
}) {
    const [open, setOpen] = useState(false);
    const [filters, setFilters] = useState(initialFilters);
    const [page, setPage] = useState(1);
    const [reload, setReload] = useState(0);
    const [response, setResponse] = useState<HealthMarketResponse | null>(null);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        const delay = setTimeout(async () => {
            try {
                const params = new URLSearchParams({ ...filters, page: String(page) });
                const request = await fetch(`/api/health/market?${params}`, { signal: controller.signal, cache: "no-store" });
                const data = await request.json();
                if (!request.ok) throw new Error(data.error || "No pudimos cargar el catálogo.");
                if (!controller.signal.aborted) setResponse(data);
            } catch (cause) {
                if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No pudimos cargar el catálogo.");
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        }, 220);
        return () => { clearTimeout(delay); controller.abort(); };
    }, [filters, open, page, reload]);

    function setFilter(name: keyof typeof initialFilters, value: string) {
        if (filters[name] === value && page === 1) return;
        setResponse(null); setError(""); setLoading(true); setPage(1);
        setFilters(previous => ({ ...previous, [name]: value }));
    }
    function changePage(value: number) {
        setError(""); setLoading(true); setPage(value);
    }

    const currentPeriod = response?.period;
    const label = currentPeriod ? month.format(new Date(`${currentPeriod.slice(0, 4)}-${currentPeriod.slice(4)}-01T00:00:00Z`)) : null;
    const clinicLabel = healthClinicLabel(clinic);

    return (
        <section aria-labelledby="health-market-title" className="space-y-4 rounded-2xl border p-4 sm:p-5" style={panel}>
            <div className="space-y-1">
                <h2 id="health-market-title" className="text-xl font-semibold cc-text-primary">Explora el catálogo de isapres</h2>
                <p className="text-sm cc-text-secondary">Revisa los planes individuales que las isapres abiertas informan en comercialización en Chile. No necesitas ingresar tu edad, renta ni cargas.</p>
            </div>
            <Button type="button" variant="outline" aria-expanded={open} aria-controls="health-market-results"
                leadingIcon={<Search aria-hidden="true" className="size-4" />}
                onClick={() => { if (!open) { setError(""); setLoading(true); } setOpen(!open); }}>
                {open ? "Ocultar catálogo" : "Ver catálogo nacional"}
            </Button>
            <div id="health-market-results" hidden={!open} className="space-y-4">
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Nombre o código del plan</span>
                        <input value={filters.q} maxLength={80} onChange={e => setFilter("q", e.target.value)}
                            type="search" placeholder="Ej. 13-LF187-26" className={controlClass} style={control} />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Isapre del catálogo</span>
                        <select value={filters.insurer} onChange={e => setFilter("insurer", e.target.value)} className={controlClass} style={control}>
                            <option value="">Todas las abiertas</option>
                            {HEALTH_MARKET_INSURERS.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
                        </select>
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Región del catálogo</span>
                        <select value={filters.region} onChange={e => setFilter("region", e.target.value)} className={controlClass} style={control}>
                            <option value="">Todo Chile</option>
                            {HEALTH_MARKET_REGIONS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                        </select>
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Modalidad del plan</span>
                        <select value={filters.mode} onChange={e => setFilter("mode", e.target.value)} className={controlClass} style={control}>
                            <option value="">Todas las modalidades</option>
                            {Object.entries(CARE_MODE_INFO).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                        </select>
                    </label>
                </div>
                {clinic && clinic !== "other" && <div className="space-y-1">
                    <label className="flex items-center gap-2 text-sm font-medium">
                        <input type="checkbox" checked={filters.clinic === clinic}
                            onChange={e => setFilter("clinic", e.target.checked ? clinic : "")} />
                        Solo planes con ficha revisada para {clinicLabel}
                    </label>
                    <p className="text-xs cc-text-secondary">Se consideran las fichas del período del catálogo. Sin ficha, la cobertura queda por confirmar.</p>
                </div>}
                {error && <p role="alert" className="text-sm">{error}{" "}<button type="button" className="underline" onClick={() => {
                    setError(""); setLoading(true); setReload(value => value + 1);
                }}>Reintentar</button></p>}
                <p role="status" aria-live="polite" className="text-sm font-medium">
                    {loading ? "Cargando planes…" : response ? `${response.total === 1 ? "1 plan encontrado" : `${format.format(response.total)} planes encontrados`} de ${format.format(response.catalogTotal)} en el catálogo nacional.` : ""}
                </p>
                {label && (
                    <p className="text-xs cc-text-secondary">Corte de datos: {label}.{" "}
                        <a href={HEALTH_MARKET_SOURCE} target="_blank" rel="noopener noreferrer" className="underline">Fuente: Superintendencia de Salud</a>.
                        {" "}La oferta puede haber cambiado desde el corte; confirma disponibilidad con la isapre. No incluye planes grupales, isapres cerradas ni seguros complementarios.
                    </p>
                )}
                {response && response.catalogTotal > 0 && (
                    <details className="text-xs cc-text-secondary">
                        <summary className="cursor-pointer font-medium">Ver fichas revisadas por isapre</summary>
                        <p className="mt-2">Incluye copias externas pendientes de confirmación con la isapre. De los planes de red preferente o cerrada, contamos los que tienen respaldo para al menos una sede. No significa que se haya verificado toda su red ni que los demás planes no cubran tu clínica.</p>
                        <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                            {response.insurers.map(({ code, total, networkPlans, documented }) => (
                                <li key={code}>
                                    <strong className="block">{HEALTH_MARKET_INSURERS.find(item => item.code === code)?.name}</strong>
                                    <span className="block">{networkPlans === 0 ? "Sin planes de red en este corte" : `${format.format(documented)} de ${format.format(networkPlans)} planes de red con ficha revisada`}</span>
                                    <span className="block">{format.format(total)} planes en el catálogo</span>
                                </li>
                            ))}
                        </ul>
                    </details>
                )}
                {!loading && response?.catalogTotal === 0 && <p className="text-sm cc-text-secondary">No hay un corte nacional disponible en este momento.</p>}
                {!loading && response && response.catalogTotal > 0 && !response.plans.length &&
                    <p className="text-sm cc-text-secondary">No hay planes que coincidan. Prueba con otra región, modalidad o nombre.</p>}
                {response && response.plans.length > 0 && (
                    <>
                        <p className="text-xs cc-text-secondary">El precio base no es la prima final: no incorpora tus factores ni el GES. {clinicLabel ? `Clínica seleccionada: ${clinicLabel}.` : "La modalidad no confirma cobertura para una clínica en particular."}</p>
                        <ul className="grid gap-2 md:grid-cols-2">
                            {response.plans.map(plan => {
                                const insurer = HEALTH_MARKET_INSURERS.find(item => item.code === plan.isapreCode);
                                const coverage = plan.careMode ? matchMarketClinicSheet(clinic, { ...plan, careMode: plan.careMode }) : null;
                                return <li key={`${plan.isapreCode}:${plan.code}`} className="min-w-0 space-y-1 rounded-xl border p-3" style={control}>
                                    <p className="text-xs cc-text-secondary">{insurer?.name} · {plan.careMode ? CARE_MODE_INFO[plan.careMode].label : "Modalidad no informada"}</p>
                                    <h3 className="break-words font-semibold cc-text-primary">{plan.name || plan.code}</h3>
                                    <p className="break-all font-mono text-xs cc-text-secondary">{plan.code}</p>
                                    <p className="text-sm cc-text-secondary">Precio base: <strong>{basePrice(plan)}</strong></p>
                                    {clinicLabel && <details className="pt-1">
                                        <summary className="cursor-pointer text-sm font-medium">Cobertura en la clínica: {coverage?.externalCopy ? "Copia externa de CotizadorSalud" : coverage ? "Ficha verificada" : "No verificado"}</summary>
                                        <div className="pt-2"><HealthClinicCoverageDetail evidence={coverage} /></div>
                                    </details>}
                                    <div className="flex flex-wrap items-center gap-x-3">
                                    <button type="button" onClick={() => onUseAsCurrent(plan)} aria-label={`Usar ${plan.code} como mi plan actual`}
                                        className="min-h-11 text-sm font-semibold underline">Este es mi plan</button>
                                    {insurer && <a href={insurer.website} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 text-xs underline">
                                        Consultar con {insurer.name} <ExternalLink className="size-3" aria-hidden="true" />
                                    </a>}
                                    </div>
                                </li>;
                            })}
                        </ul>
                        {response.pages > 1 && <nav aria-label="Páginas del catálogo" className="flex flex-wrap items-center gap-3">
                            <Button type="button" variant="outline" size="sm" disabled={loading || response.page === 1} onClick={() => changePage(response.page - 1)}>Anterior</Button>
                            <span className="text-sm cc-text-secondary">Página {response.page} de {response.pages}</span>
                            <Button type="button" variant="outline" size="sm" disabled={loading || response.page === response.pages} onClick={() => changePage(response.page + 1)}>Siguiente</Button>
                        </nav>}
                    </>
                )}
            </div>
        </section>
    );
}
