"use client";

import { readStatement } from "@/lib/health/statement";
import { HealthClinicPicker } from "./HealthClinicCoverage";
import { HealthGoalPicker, healthGoalResultCopy } from "./HealthGoalPicker";
import { HealthMarketCatalog } from "./HealthMarketCatalog";
import { HealthComparisonTable } from "./HealthComparisonTable";
import { HealthNotices } from "./HealthNotices";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, HeartPulse, Loader2, Lock, Plus, Search, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Eyebrow, DisplayHeading } from "@/components/cc/Eyebrow";
import { HealthAdvisorService } from "@/lib/api";
import { parseHealthCurrentPrice, parseHealthReportedPercentage, type HealthPriceInputUnit, type HealthReportedCoverage } from "@/lib/health/currentPlan";
import { HEALTH_TOPICS } from "@/lib/health/knowledge";
import { CARE_MODE_INFO, ISAPRES } from "@/lib/health/rules";
import type { HealthAdvice, HealthClinicSelection, HealthComparisonGoal, HealthCurrentSituation, HealthCareMode, HealthPlanQuote, HealthPlanSearchResult } from "@/lib/types";

const REGIONS = [
    [15, "Arica y Parinacota"], [1, "Tarapacá"], [2, "Antofagasta"], [3, "Atacama"], [4, "Coquimbo"], [5, "Valparaíso"],
    [13, "Metropolitana"], [6, "O'Higgins"], [7, "Maule"], [16, "Ñuble"], [8, "Biobío"], [9, "Araucanía"], [14, "Los Ríos"],
    [10, "Los Lagos"], [11, "Aysén"], [12, "Magallanes"],
] as const;
const LEVELS = [["Poco", 1], ["Normal", 2], ["Harto", 3]] as const;
const MODES: [HealthCareMode, string][] = [["libre_eleccion", "Libre elección"], ["preferente", "Con red preferente"], ["cerrado", "Plan cerrado"]];
const field = "w-full rounded-lg border px-3 py-2 text-sm";
const fieldStyle = { borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" };
const money = (value: number) => `$${Math.round(value).toLocaleString("es-CL")}`;
const uf = (value: number) => `${value.toLocaleString("es-CL", { maximumFractionDigits: 2 })} UF`;
const period = (value: string | null) => value ? `${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"][Number(value.slice(4, 6)) - 1]} ${value.slice(0, 4)}` : "";

export function HealthAdvisor() {
    const [clinic, setClinic] = useState<HealthClinicSelection>("");
    const [goal, setGoal] = useState<HealthComparisonGoal>("balanced");
    const [situation, setSituation] = useState<HealthCurrentSituation>("isapre");
    const [isapre, setIsapre] = useState<number>(ISAPRES[0].code);
    const [planQuery, setPlanQuery] = useState("");
    const [searchState, setSearchState] = useState<"idle" | "loading" | "found" | "empty" | "error">("idle");
    const [compareError, setCompareError] = useState("");
    const [planResults, setPlanResults] = useState<HealthPlanSearchResult[]>([]);
    const [plan, setPlan] = useState<Pick<HealthPlanSearchResult, "isapreCode" | "code" | "name"> | null>(null);
    const pdfController = useRef<AbortController | null>(null);
    const [pdfState, setPdfState] = useState<'idle' | 'loading' | 'failed'>('idle');
    useEffect(() => () => pdfController.current?.abort(), []);
    function resetReading() {
        pdfController.current?.abort();
        pdfController.current = null;
        setReading(null);
        setPdfState('idle');
    }
    async function previewPdf(file: File) {
        resetReading();
        const controller = new AbortController();
        pdfController.current = controller;
        setPdfState('loading');
        const timer = window.setTimeout(() => {
            if (pdfController.current === controller) {
                controller.abort();
                setPdfState('failed');
            }
        }, 20000);
        try {
            const { readStatementPdf } = await import('@/lib/health/statementPdf');
            const preview = await readStatementPdf(file, controller.signal);
            if (!controller.signal.aborted) {
                setReading(preview);
                setPdfState('idle');
            }
        } catch {
            if (!controller.signal.aborted) setPdfState('failed');
        } finally {
            window.clearTimeout(timer);
        }
    }
    const [reading, setReading] = useState<ReturnType<typeof readStatement> | null>(null);
    const [manual, setManual] = useState(false);
    const [ambulatory, setAmbulatory] = useState("");
    const [hospital, setHospital] = useState("");
    const [currentPrice, setCurrentPrice] = useState("");
    const [currentUnit, setCurrentUnit] = useState<HealthPriceInputUnit>("UF");
    const [age, setAge] = useState("");
    const [dependents, setDependents] = useState<string[]>([]);
    const [income, setIncome] = useState("");
    const [region, setRegion] = useState(13);
    const [usage, setUsage] = useState({ consultas: 2, examenes: 2, hospitalizacion: 1 });
    const [network, setNetwork] = useState("");
    const [modes, setModes] = useState<HealthCareMode[]>([]);
    const [birth, setBirth] = useState(false);
    const [premium, setPremium] = useState("");
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState<{ data: HealthAdvice; situation: HealthCurrentSituation; manualCoverage: HealthReportedCoverage | null; clinic: HealthClinicSelection } | null>(null);
    const advice = result?.data;
    const goalInfo = advice?.goalResult ? healthGoalResultCopy(advice.goalResult) : null;
    const resultClinic = result?.clinic ?? "";
    const useManual = situation === "isapre" && manual;
    const clinicNeeded = goal === "clinic" && (!clinic || clinic === "other");
    const resultRef = useRef<HTMLDivElement>(null);
    const manualTitle = useRef<HTMLHeadingElement>(null);
    const requestRevision = useRef(0);
    const compareTitle = useRef<HTMLHeadingElement>(null);

    // Discard delayed responses when the search text or insurer changed.
    useEffect(() => {
        setPlanResults([]);
        if (situation !== "isapre" || useManual || plan || planQuery.trim().length < 3) { setSearchState("idle"); return; }
        let current = true;
        setSearchState("loading");
        const timer = setTimeout(() => {
            HealthAdvisorService.searchPlans(planQuery, isapre).then(results => {
                if (!current) return;
                setPlanResults(results);
                setSearchState(results.length ? "found" : "empty");
            }).catch(() => { if (current) setSearchState("error"); });
        }, 300);
        return () => { current = false; clearTimeout(timer); };
    }, [planQuery, isapre, plan, situation, useManual]);

    useEffect(() => {
        if (!advice || !resultRef.current) return;
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        resultRef.current.focus({ preventScroll: true });
        resultRef.current.scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth", block: "start" });
    }, [advice]);

    async function compare(event: React.FormEvent) {
        event.preventDefault();
        setCompareError("");
        setResult(null);
        if (situation === "isapre" && !useManual && !plan && planQuery.trim()) {
            setCompareError("Selecciona tu plan en la lista o elige «Ingresar datos de mi cartola». Puedes conservar el precio que ingresaste.");
            return;
        }
        if (clinicNeeded) {
            setCompareError("Elige una clínica o sede con ficha revisada.");
            return;
        }
        const reported = situation === "isapre" ? parseHealthCurrentPrice(currentPrice, currentUnit) : null;
        if (situation === "isapre" && currentPrice.trim() && reported === null) {
            setCompareError(currentUnit === "CLP" ? "Ingresa el precio en pesos enteros, por ejemplo 134.500." : "Ingresa el precio en UF, por ejemplo 4,85.");
            return;
        }
        const manualCoverage = useManual ? {
            ambulatoryPct: parseHealthReportedPercentage(ambulatory),
            hospitalPct: parseHealthReportedPercentage(hospital),
        } : null;
        if (manualCoverage && ((ambulatory.trim() && manualCoverage.ambulatoryPct === null) || (hospital.trim() && manualCoverage.hospitalPct === null))) {
            setCompareError("Ingresa porcentajes entre 0 y 100. Si no los sabes, deja el campo en blanco.");
            return;
        }
        if (manualCoverage && reported === null && manualCoverage.ambulatoryPct === null && manualCoverage.hospitalPct === null) {
            setCompareError("Ingresa el valor mensual o al menos un porcentaje de tu cartola para comparar.");
            return;
        }
        const revision = ++requestRevision.current;
        setLoading(true);
        try {
            const result = await HealthAdvisorService.getAdvice({
                goal: useManual && goal === "coverage" ? "balanced" : goal,
                baselineSystem: situation,
                ...(clinic && clinic !== "other" ? { clinicId: clinic } : {}),
                beneficiaries: [{ age: Number(age), role: "cotizante" }, ...dependents.filter(Boolean).map(value => ({ age: Number(value), role: "carga" as const }))],
                taxableIncome: Number(income.replace(/\D/g, "")),
                region,
                usage,
                preferredNetwork: network || undefined,
                careModes: modes,
                needsBirthCoverage: birth,
                currentPlan: situation === "isapre" && !useManual && plan ? { isapreCode: plan.isapreCode, code: plan.code } : null,
                currentMonthlyUf: currentUnit === "UF" ? reported : null,
                currentMonthlyClp: currentUnit === "CLP" ? reported : null,
                supplementaryPremiumUf: premium ? Number(premium.replace(",", ".")) : null,
            });
            if (requestRevision.current === revision) setResult({ data: result, situation, manualCoverage, clinic });
        } catch (error) {
            if (requestRevision.current === revision) setCompareError(error instanceof Error ? error.message : "No pudimos comparar. Intenta nuevamente.");
        } finally {
            if (requestRevision.current === revision) setLoading(false);
        }
    }

    function clearComparison() {
        requestRevision.current++;
        setCompareError("");
        setResult(null);
        setLoading(false);
    }

    function switchManual(next: boolean) {
        clearComparison();
        resetReading();
        setManual(next);
        setPlan(null);
        setPlanQuery("");
        setPlanResults([]);
        if (next && goal === "coverage") setGoal("balanced");
        if (!next) { setAmbulatory(""); setHospital(""); }
    }

    useEffect(() => {
        if (useManual) manualTitle.current?.focus({ preventScroll: true });
    }, [useManual]);

    function useCatalogPlan(candidate: { isapreCode: number; code: string; name: string }) {
        switchManual(false);
        setSituation("isapre");
        setIsapre(candidate.isapreCode);
        setPlan(candidate);
        setPlanQuery("");
        setCompareError("");
        setResult(null);
        compareTitle.current?.focus();
    }

    const canCompare = Boolean(age) && income.replace(/\D/g, "") !== "" && !loading && !clinicNeeded;

    return (
        <div className="w-full space-y-8">
            <div className="space-y-2">
                <Eyebrow>Salud</Eyebrow>
                <DisplayHeading size={32}>Mi plan de salud</DisplayHeading>
                <p className="w-full text-base font-medium leading-relaxed cc-text-secondary">
                    ¿Te conviene tu isapre, Fonasa o Fonasa con un seguro? Estimamos costos para tu hogar a partir de los planes en venta del catálogo,
                    con los datos oficiales de la Superintendencia de Salud.
                </p>
                <p className="flex items-center gap-1.5 text-xs cc-text-tertiary">
                    <Lock className="h-3.5 w-3.5" /> No guardamos lo que escribes ni pedimos diagnósticos. Convive compara: no vende planes ni cobra comisión.
                </p>
                <a href="#comparar-mi-plan" className="inline-flex min-h-11 items-center font-semibold underline cc-text-primary">Comparar mi plan y encontrar alternativas</a>
            </div>

            <HealthClinicPicker selection={clinic} onSelect={setClinic} />

            <HealthMarketCatalog key={clinic} clinic={clinic} onUseAsCurrent={useCatalogPlan} />

            <form onChange={clearComparison} onSubmit={compare} aria-labelledby="comparar-mi-plan" className="space-y-6 rounded-2xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                <div className="space-y-1">
                    <h2 id="comparar-mi-plan" ref={compareTitle} tabIndex={-1} className="scroll-mt-6 text-xl font-semibold cc-text-primary">Compara con tu plan actual</h2>
                    <p className="text-sm cc-text-secondary">Indica qué plan tienes y lo que pagas para buscar alternativas en tu región. Si no encuentras tu plan, usa el valor y los porcentajes de tu cartola.</p>
                </div>
                <HealthGoalPicker goal={goal} onGoal={next => { clearComparison(); setGoal(next); }} clinic={clinic} onClinic={next => { clearComparison(); setClinic(next); }} manual={useManual} />
                <fieldset className="space-y-3">
                    <legend className="font-semibold cc-text-primary">¿Dónde estás hoy?</legend>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Sistema de salud actual">
                        {([["isapre", "En una isapre"], ["fonasa", "En Fonasa"], ["none", "No sé / sin sistema"]] as const).map(([value, label]) => (
                            <button key={value} type="button" role="radio" aria-checked={situation === value} onClick={() => {
                                if (situation === value) return;
                                clearComparison();
                                if (value === "isapre" && manual && goal === "coverage") setGoal("balanced");
                                resetReading();
                                setSituation(value);
                            }}
                                className="rounded-full border px-3 py-1.5 text-sm"
                                style={{ borderColor: situation === value ? "var(--cc-brand-500)" : "var(--cc-line)", color: situation === value ? "var(--cc-brand-500)" : undefined }}>
                                {label}
                            </button>
                        ))}
                    </div>
                    {situation === "isapre" && (
                        <div className="space-y-3">
                          <div className={`grid gap-3 ${useManual ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
                            {!useManual && <label className="space-y-1 text-xs cc-text-secondary">Isapre
                                <select value={isapre} onChange={event => { setIsapre(Number(event.target.value)); setPlan(null); setPlanQuery(""); }} className={field} style={fieldStyle}>
                                    {ISAPRES.filter(item => item.open).map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
                                </select>
                            </label>}
                            {useManual ? <div className="space-y-1 rounded-lg border p-2" style={fieldStyle}>
                                <h3 ref={manualTitle} tabIndex={-1} className="text-sm font-semibold cc-text-primary">Mi plan según mi cartola</h3>
                                <details className="text-sm cc-text-secondary" onToggle={e => { if (!e.currentTarget.open) resetReading(); }}>
                                    <summary className="cursor-pointer py-2 underline">Leer mi cartola en este dispositivo</summary>
                                    <p>Al seleccionar un PDF o pegar texto autorizas la lectura en este navegador. El archivo y su texto no se suben ni se guardan. Al comparar se envía el precio al cálculo privado, sin los porcentajes ni el documento.</p>
                                    <label className="block py-2">PDF con texto, sin clave, hasta 8 MB y 20 páginas
                                        <input type="file" accept="application/pdf,.pdf" className="mt-2 block w-full text-xs" onChange={event => {
                                            const file = event.currentTarget.files?.[0];
                                            event.currentTarget.value = "";
                                            if (file) void previewPdf(file);
                                        }} />
                                    </label>
                                    {pdfState === 'loading' && <p role="status">Leyendo el PDF en tu dispositivo…</p>}
                                    {pdfState === 'failed' && <p role="alert">No pudimos leer el PDF. Revisa el formato y los límites o pega solo las líneas de precio y cobertura.</p>}
                                    <p>También puedes pegar las líneas de precio mensual y cobertura, sin RUT ni diagnósticos.</p>
                                    <textarea aria-label="Pegar texto de cartola" autoComplete="off" spellCheck={false} value="" onChange={() => undefined}
                                        className="mt-2 w-full rounded-lg border p-2" placeholder="Precio mensual: 4,85 UF"
                                        onPaste={e => {
                                            e.preventDefault();
                                            resetReading();
                                            const text = e.clipboardData.getData("text/plain");
                                            setReading(readStatement(text.length <= 30000 ? text : ""));
                                        }} />
                                    {reading && (reading.price || reading.ambulatory || reading.hospital ? <>
                                        <p role="status">Precio mensual {reading.price ? reading.price + " " + reading.unit : "sin dato"} · Ambulatoria {reading.ambulatory ? reading.ambulatory + "%" : "sin dato"} · Hospitalaria {reading.hospital ? reading.hospital + "%" : "sin dato"}</p>
                                        <button type="button" className="py-2 font-semibold underline" onClick={() => {
                                            clearComparison();
                                            setCurrentPrice(reading.price); setCurrentUnit(reading.unit);
                                            setHospital(reading.hospital); setAmbulatory(reading.ambulatory);
                                            resetReading();
                                        }}>Reemplazar los tres campos y revisar</button>
                                    </> : <p role="alert">No encontré valores únicos con etiqueta. Escríbelos manualmente.</p>)}
                                </details>
                                <button type="button" className="min-h-9 text-xs underline cc-text-primary" onClick={() => switchManual(false)}>Volver a buscar en el catálogo</button>
                            </div> : <div className="relative space-y-1 text-xs cc-text-secondary">
                                <label htmlFor="health-plan">Código o nombre del plan (en tu cartola)</label>
                                {plan ? (
                                    <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm" style={fieldStyle}>
                                        <span className="min-w-0 truncate cc-text-primary"><span className="font-mono">{plan.code}</span> · {plan.name}</span>
                                        <button type="button" className="shrink-0 underline" onClick={() => { clearComparison(); setPlan(null); setPlanQuery(""); }}>Cambiar</button>
                                    </div>
                                ) : (
                                    <div className="relative">
                                        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 cc-text-tertiary" aria-hidden="true" />
                                        <input id="health-plan" value={planQuery} onChange={event => setPlanQuery(event.target.value)} placeholder="Ej: 13-SF1046" autoComplete="off"
                                            className={`${field} pl-9`} style={fieldStyle} />
                                    </div>
                                )}
                                {!plan && searchState !== "idle" && (
                                    <p role="status" className="mt-1 cc-text-secondary">
                                        {searchState === "loading" && "Buscando en el catálogo…"}
                                        {searchState === "found" && "Selecciona tu plan en la lista."}
                                        {searchState === "empty" && "No encontramos ese plan. Prueba el código exacto de tu cartola."}
                                        {searchState === "error" && "La búsqueda no está disponible ahora. Cambia el texto para reintentar o sigue con el precio de tu cartola."}
                                    </p>
                                )}
                                {!plan && <div className="flex flex-wrap gap-x-3">
                                    <button type="button" className="min-h-9 underline cc-text-primary" onClick={() => switchManual(true)}>Ingresar datos de mi cartola</button>
                                    {planQuery.trim() && <button type="button" className="min-h-9 underline" onClick={() => { setPlanQuery(""); setCompareError(""); }}>Solo quiero comparar precios</button>}
                                </div>}
                                {!plan && planResults.length > 0 && (
                                    <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border text-sm shadow-lg" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                        {planResults.map(item => (
                                            <li key={`${item.isapreCode}-${item.code}`}>
                                                <button type="button" onClick={() => { setPlan(item); setPlanResults([]); }} className="w-full px-3 py-2 text-left hover:bg-[var(--cc-paper-warm)]">
                                                    <span className="font-mono cc-text-primary">{item.code}</span> · {item.name}
                                                    {!item.selling && <span className="cc-text-tertiary"> (ya no se vende)</span>}
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>}
                            <div className="space-y-1 text-xs cc-text-secondary">
                                <label htmlFor="health-current-price">Lo que pagas al mes (opcional)</label>
                                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1">
                                    <input id="health-current-price" aria-describedby="health-current-price-note" inputMode={currentUnit === "CLP" ? "numeric" : "decimal"}
                                        maxLength={13} autoComplete="off" value={currentPrice} onChange={event => setCurrentPrice(event.target.value)}
                                        placeholder={currentUnit === "CLP" ? "Ej: 134.500" : "Ej: 4,85"} className={field} style={fieldStyle} />
                                    <select aria-label="Moneda de tu precio actual" value={currentUnit} onChange={event => {
                                        setCurrentPrice(""); setCurrentUnit(event.target.value === "CLP" ? "CLP" : "UF");
                                    }} className="min-h-10 rounded-lg border px-2 text-sm" style={fieldStyle}>
                                        <option value="UF">UF</option><option value="CLP">Pesos</option>
                                    </select>
                                </div>
                                <p id="health-current-price-note">Usa el valor mensual total de tu cartola, antes de bonos y copagos.</p>
                            </div>
                          </div>
                          {useManual && <fieldset className="space-y-2 rounded-lg border p-3" style={fieldStyle}>
                            <legend className="px-1 text-sm font-medium cc-text-primary">Porcentajes de tu cartola (opcionales)</legend>
                            <p id="health-manual-note" className="text-xs cc-text-secondary">Escribe solo los porcentajes que conozcas. Se muestran al lado de los datos del catálogo, pero no se usan para afirmar una mejora ni cobertura en tu clínica. No se envían ni se guardan.</p>
                            <div className="grid gap-2 sm:grid-cols-2">
                                <label className="space-y-1 text-xs cc-text-secondary">Ambulatoria (%)
                                    <input id="health-manual-amb" value={ambulatory} onChange={event => setAmbulatory(event.target.value)} maxLength={6} inputMode="decimal" autoComplete="off"
                                        aria-describedby="health-manual-note" placeholder="Ej: 60" className={field} style={fieldStyle} />
                                </label>
                                <label className="space-y-1 text-xs cc-text-secondary">Hospitalaria (%)
                                    <input id="health-manual-hosp" value={hospital} onChange={event => setHospital(event.target.value)} maxLength={6} inputMode="decimal" autoComplete="off"
                                        aria-describedby="health-manual-note" placeholder="Ej: 80" className={field} style={fieldStyle} />
                                </label>
                            </div>
                          </fieldset>}
                        </div>
                    )}
                </fieldset>

                <fieldset className="space-y-3">
                    <legend className="font-semibold cc-text-primary">Tu familia</legend>
                    <div className="grid gap-3 sm:grid-cols-3">
                        <label className="space-y-1 text-xs cc-text-secondary">Tu edad
                            <input required type="number" inputMode="numeric" min={0} max={120} value={age} onChange={event => setAge(event.target.value)} placeholder="Ej: 38" className={field} style={fieldStyle} />
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">Renta imponible mensual ($)
                            <input required inputMode="numeric" value={income} onChange={event => setIncome(event.target.value.replace(/[^\d.]/g, ""))} placeholder="Ej: 1.800.000" className={field} style={fieldStyle} />
                            <span className="block">Tu sueldo bruto imponible, el de la liquidación.</span>
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">Región
                            <select value={region} onChange={event => setRegion(Number(event.target.value))} className={field} style={fieldStyle}>
                                {REGIONS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                            </select>
                        </label>
                    </div>
                    <div className="space-y-2">
                        <p className="text-xs cc-text-secondary">Cargas (cónyuge o conviviente civil, hijos y otras personas que entren a tu plan)</p>
                        <div className="flex flex-wrap items-center gap-2">
                            {dependents.map((value, index) => (
                                <span key={index} className="inline-flex items-center gap-1 rounded-lg border pl-2" style={fieldStyle}>
                                    <input type="number" inputMode="numeric" min={0} max={120} value={value} aria-label={`Edad de la carga ${index + 1}`}
                                        onChange={event => setDependents(current => current.map((item, i) => i === index ? event.target.value : item))}
                                        placeholder="Edad" className="w-16 bg-transparent py-1.5 text-sm outline-none" />
                                    <button type="button" aria-label="Quitar carga" className="px-2 py-1.5" onClick={() => setDependents(current => current.filter((_, i) => i !== index))}>
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                </span>
                            ))}
                            {dependents.length < 10 && (
                                <Button type="button" size="sm" variant="outline" onClick={() => setDependents(current => [...current, ""])} leadingIcon={<Plus className="h-3.5 w-3.5" />}>
                                    Agregar carga
                                </Button>
                            )}
                        </div>
                    </div>
                </fieldset>

                <fieldset className="space-y-3">
                    <legend className="font-semibold cc-text-primary">Cuánto se atienden</legend>
                    <div className="grid gap-3 sm:grid-cols-3">
                        {([["consultas", "Consultas médicas"], ["examenes", "Exámenes e imágenes"], ["hospitalizacion", "Hospitalización y cirugía"]] as const).map(([key, label]) => (
                            <div key={key} className="space-y-1 text-xs cc-text-secondary">
                                <span>{label}</span>
                                <div className="flex gap-1" role="radiogroup" aria-label={label}>
                                    {LEVELS.map(([levelLabel, level]) => (
                                        <button key={level} type="button" role="radio" aria-checked={usage[key] === level}
                                            onClick={() => setUsage(current => ({ ...current, [key]: level }))}
                                            className="flex-1 rounded-lg border px-2 py-1.5 text-sm"
                                            style={{ borderColor: usage[key] === level ? "var(--cc-brand-500)" : "var(--cc-line)", color: usage[key] === level ? "var(--cc-brand-500)" : undefined }}>
                                            {levelLabel}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                    <details className="rounded-lg border p-3 text-sm" style={{ borderColor: "var(--cc-line)" }}>
                        <summary className="cursor-pointer font-semibold cc-text-primary">Más preferencias (opcional)</summary>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1 text-xs cc-text-secondary">Palabra en el nombre del plan (opcional)
                                <input value={network} maxLength={60} onChange={event => setNetwork(event.target.value)} placeholder="Ej: Alemana, UC Christus, Indisa" className={field} style={fieldStyle} />
                            </label>
                            <p className="text-xs cc-text-secondary">Buscar por nombre no verifica prestadores. Confirma la red con la isapre.</p>
                            <label className="space-y-1 text-xs cc-text-secondary">Prima de un seguro complementario que ya cotizaste (UF al mes)
                                <input inputMode="decimal" value={premium} onChange={event => setPremium(event.target.value)} placeholder="Ej: 1,2" className={field} style={fieldStyle} />
                            </label>
                            <div className="space-y-1 text-xs cc-text-secondary">
                                <span>Tipo de plan</span>
                                <div className="flex flex-wrap gap-3">
                                    {MODES.map(([mode, label]) => (
                                        <label key={mode} className="flex items-center gap-1.5 text-sm cc-text-primary">
                                            <input type="checkbox" checked={modes.includes(mode)}
                                                onChange={event => setModes(current => event.target.checked ? [...current, mode] : current.filter(item => item !== mode))} />
                                            {label}
                                        </label>
                                    ))}
                                </div>
                            </div>
                            <label className="flex items-center gap-2 text-sm cc-text-primary">
                                <input type="checkbox" checked={birth} onChange={event => setBirth(event.target.checked)} />
                                Planeamos un embarazo (descarta planes con parto restringido)
                            </label>
                        </div>
                    </details>
                </fieldset>

                <Button type="submit" disabled={!canCompare} leadingIcon={loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <HeartPulse className="h-4 w-4" />}>
                    {loading ? "Buscando alternativas…" : "Buscar alternativas"}
                </Button>
                {compareError && <p role="alert" className="text-sm font-semibold text-danger-fg">{compareError}</p>}
            </form>

            {advice && result && (
                <div ref={resultRef} tabIndex={-1} aria-label="Resultados de la comparación" className="min-w-0 scroll-mt-6 space-y-5">
                    <section className="rounded-2xl border p-5" style={{ borderColor: "var(--cc-brand-500)", background: "var(--cc-paper-warm)" }}>
                        <Eyebrow>{goalInfo ? "Tu prioridad" : "Punto de partida"}</Eyebrow>
                        {goalInfo && <div aria-label="Resultado de tu prioridad" className="space-y-1">
                            <h3 className="mt-1 text-lg font-semibold cc-text-primary">{goalInfo.heading}</h3>
                            <p className="text-sm cc-text-secondary">{goalInfo.description}</p>
                            {advice.goalResult && advice.goalResult.total > advice.alternatives.length && advice.alternatives.length > 0 &&
                                <p className="text-xs cc-text-secondary">Mostramos {advice.alternatives.length} de {advice.goalResult.total.toLocaleString("es-CL")} opciones que cumplen los filtros.</p>}
                            <a href="#prioridad-salud" className="inline-flex min-h-10 items-center text-sm font-medium underline">Cambiar prioridad</a>
                        </div>}
                        {!goalInfo && <p className="mt-1 text-lg font-semibold leading-snug cc-text-primary">{result.situation === "fonasa" ? "Tu punto de partida es Fonasa. Compara su aporte y modalidad de atención con las alternativas." : result.manualCoverage ? "Compara tu cartola con las alternativas del catálogo." : advice.verdict}</p>}
                        <p className="mt-2 text-sm cc-text-secondary">Referencia 7% del mes: {money(advice.legalContributionClp)} al mes · UF {money(advice.ufValue)} ({advice.ufDate})</p>
                    </section>

                    <HealthNotices notices={advice.notices ?? []} />

                    {advice.currentPlanNotFound && <p role="status" className="text-sm cc-text-secondary">No encontramos el plan seleccionado en el catálogo actual. La cobertura no está disponible para comparar.</p>}
                    {(result.situation !== "none" || advice.alternatives.length > 0 || !advice.goalResult) &&
                        <HealthComparisonTable advice={advice} situation={result.situation} clinic={resultClinic} manualCoverage={result.manualCoverage} />}
                    <div className="grid gap-3 lg:grid-cols-2">
                        {advice.current && <QuoteCard quote={advice.current} title="Tu plan actual" highlight={false} />}
                        {advice.alternatives.map((quote, index) => <QuoteCard key={`${quote.plan.isapreCode}-${quote.plan.code}`} quote={quote} title={`Alternativa ${index + 1}`} highlight={index === 0} />)}
                    </div>
                    {!advice.goalResult && !advice.alternatives.length && (
                        <p className="text-sm cc-text-secondary">No encontramos planes en venta con esos filtros en tu región. Prueba sin el filtro por nombre o sin el tipo de plan.</p>
                    )}

                    {(advice.goalResult === undefined || result.situation === "fonasa") && <section className="grid gap-3 lg:grid-cols-3">
                        <article className="rounded-2xl border p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                            <p className="text-xs font-semibold uppercase tracking-wide cc-text-tertiary">Fonasa · tramo {advice.fonasa.tramo}</p>
                            <p className="font-serif text-2xl cc-text-primary">{money(advice.fonasa.monthlyClp)}<span className="text-sm cc-text-secondary"> /mes</span></p>
                            <ul className="mt-2 space-y-1 text-sm cc-text-secondary">{advice.fonasa.notes.map(note => <li key={note}>· {note}</li>)}</ul>
                        </article>
                        {advice.fonasaWithInsurance.map(scenario => (
                            <article key={scenario.kind} className="rounded-2xl border p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <p className="text-xs font-semibold uppercase tracking-wide cc-text-tertiary">
                                    Fonasa + seguro {scenario.kind === "complementario" ? "complementario" : "catastrófico"}
                                </p>
                                <p className="font-serif text-2xl cc-text-primary">
                                    {scenario.totalClp[0] === scenario.totalClp[1] ? money(scenario.totalClp[0]) : `${money(scenario.totalClp[0])} – ${money(scenario.totalClp[1])}`}
                                    <span className="text-sm cc-text-secondary"> /mes</span>
                                </p>
                                <p className="text-xs cc-text-tertiary">
                                    Prima {scenario.premiumUf[0] === scenario.premiumUf[1] ? uf(scenario.premiumUf[0]) : `${uf(scenario.premiumUf[0])} a ${uf(scenario.premiumUf[1])}`}
                                    {scenario.quoted ? " (la que cotizaste)" : " · rango de mercado, cotiza para tu edad"}
                                </p>
                                <ul className="mt-2 space-y-1 text-sm cc-text-secondary">{scenario.notes.map(note => <li key={note}>· {note}</li>)}</ul>
                            </article>
                        ))}
                    </section>}

                    <footer className="space-y-2 rounded-2xl border p-4 text-xs cc-text-secondary" style={{ borderColor: "var(--cc-line)" }}>
                        <p className="flex items-start gap-1.5"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {advice.disclaimer}</p>
                        <p>Planes vigentes según la Superintendencia de Salud{advice.dataPeriod ? ` (${period(advice.dataPeriod)})` : ""}. Fuentes:</p>
                        <ul className="flex flex-wrap gap-x-4 gap-y-1">
                            {advice.sources.map(source => (
                                <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">{source.label} <ExternalLink className="h-3 w-3" /></a></li>
                            ))}
                        </ul>
                    </footer>
                </div>
            )}

            <section className="space-y-3">
                <Eyebrow>Lo que conviene saber</Eyebrow>
                <div className="space-y-2">
                    {HEALTH_TOPICS.map(topic => (
                        <details id={`tema-${topic.id}`} key={topic.id} className="scroll-mt-6 rounded-xl border p-3" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                            <summary className="cursor-pointer text-sm font-semibold cc-text-primary">{topic.title}</summary>
                            <p className="mt-2 text-sm leading-relaxed cc-text-secondary">{topic.body}</p>
                            {topic.norm && (
                                <p className="mt-1 text-xs cc-text-tertiary">
                                    {topic.norm}{topic.verified && " · verificado en el texto oficial"}
                                </p>
                            )}
                        </details>
                    ))}
                </div>
                <p className="text-xs cc-text-tertiary">¿Un caso más específico? Pregúntale a CoCo: revisa la ley y la jurisprudencia vigentes.</p>
            </section>
        </div>
    );
}

function QuoteCard({ quote, title, highlight }: { quote: HealthPlanQuote; title: string; highlight: boolean }) {
    return (
        <article className="flex flex-col gap-2 rounded-2xl border p-4" style={{ borderColor: highlight ? "var(--cc-brand-500)" : "var(--cc-line)", background: "var(--cc-paper)" }}>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide cc-text-tertiary">{title}</p>
                    <p className="font-semibold cc-text-primary">{quote.plan.isapreName} · {quote.plan.name}</p>
                    <p className="text-xs cc-text-tertiary">
                        Código <span className="font-mono">{quote.plan.code}</span> · {CARE_MODE_INFO[quote.plan.careMode].label.toLowerCase()}
                        {quote.plan.annualCapUf !== null && ` · tope ${quote.plan.annualCapUf.toLocaleString("es-CL")} UF/año`}
                    </p>
                    <p className="text-xs cc-text-secondary">{CARE_MODE_INFO[quote.plan.careMode].note}</p>
                </div>
                <div className="text-right">
                    <p className="font-serif text-2xl leading-none cc-text-primary">{money(quote.monthlyClp)}</p>
                    <p className="text-xs cc-text-secondary">{uf(quote.monthlyUf)} /mes</p>
                </div>
            </div>
            <p className="text-sm cc-text-secondary">
                {quote.outOfPocketClp > 0 ? `${money(quote.outOfPocketClp)} sobre el 7% referencial` : `Sin monto adicional sobre el 7% referencial en esta estimación`}
            </p>
            {quote.reasons.map(reason => <p key={reason} className="text-sm font-medium cc-text-primary">{reason}</p>)}
            {quote.warnings.map(warning => (
                <p key={warning} className="flex items-start gap-1.5 text-xs" style={{ color: "var(--cc-warning-fg)" }}>
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {warning}
                </p>
            ))}
        </article>
    );
}
