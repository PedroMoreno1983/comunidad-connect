"use client";

import { CoCoMark } from "@/components/CoCo/CoCoMark";
import { useEffect, useMemo, useState } from "react";
import {
    Activity,
    AlertTriangle,
    ArrowRight,
    CalendarDays,
    CheckCircle2,
    Download,
    Droplets,
    Gauge,
    Loader2,
    Plus,
    RadioTower,
    Wrench,
    X,
    Zap,
} from "lucide-react";
import { CocoCasesService, MaintenanceService } from "@/lib/api";
import { useAuth } from "@/lib/authContext";
import { useToast } from "@/components/ui/Toast";
import { ModuleFlow } from "@/components/ui/ModuleFlow";
import { Eyebrow, DisplayHeading } from "@/components/cc/Eyebrow";
import type { BuildingAsset, CocoCase, MaintenanceLog, MaintenanceServiceRow } from "@/lib/types";

const emptyServices: MaintenanceServiceRow[] = [];
const emptyCases: CocoCase[] = [];
const emptyAssets: BuildingAsset[] = [];
const emptyLogs: MaintenanceLog[] = [];

const categories = ["plomeria", "electrico", "ascensor", "seguridad", "limpieza", "otro"] as const;


function dateLabel(value?: string | null) {
    if (!value) return "Sin fecha";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("es-CL", { day: "2-digit", month: "short" });
}

function money(value: number) {
    return new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(value);
}

function statusLabel(status?: string | null) {
    if (status === "completed" || status === "resolved" || status === "closed") return "Resuelto";
    if (status === "in-progress" || status === "in_progress" || status === "accepted") return "En curso";
    if (status === "awaiting_confirmation") return "Por confirmar";
    if (status === "cancelled") return "Cancelado";
    return "Pendiente";
}

function healthOf(asset: BuildingAsset) {
    return asset.healthStatus || "optimal";
}

function serviceTypeOf(item: MaintenanceServiceRow) {
    return item.service_type || item.category || "otro";
}

function serviceDateOf(item: MaintenanceServiceRow) {
    return item.scheduled_date || item.preferred_date || item.created_at;
}

export default function MantenimientoAdminPage() {
    const { user } = useAuth();
    const { toast } = useToast();
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<"operacion" | "activos" | "sensores">("operacion");
    const [services, setServices] = useState<MaintenanceServiceRow[]>([]);
    const [cases, setCases] = useState<CocoCase[]>([]);
    const [assets, setAssets] = useState<BuildingAsset[]>([]);
    const [logs, setLogs] = useState<MaintenanceLog[]>([]);
    const [showTask, setShowTask] = useState(false);
    const [saving, setSaving] = useState(false);
    const [updatingCaseId, setUpdatingCaseId] = useState<string | null>(null);
    const [form, setForm] = useState({
        title: "",
        description: "",
        service_type: "plomeria",
        scheduled_date: "",
    });

    async function loadData() {
        setLoading(true);

        try {
            const data = await MaintenanceService.getAdminOverview();
            setServices(data.services);
            setCases(data.cases);
            setAssets(data.assets);
            setLogs(data.logs);
        } catch (error) {
            console.error("[Maintenance] overview load failed:", error);
            setServices(emptyServices);
            setCases(emptyCases);
            setAssets(emptyAssets);
            setLogs(emptyLogs);
        }
        setLoading(false);
    }

    useEffect(() => {
        loadData();
        // Mantencion recarga cuando cambia el usuario activo.
    }, []);

    const metrics = useMemo(() => {
        const activeCases = cases.filter(item => !["resolved", "closed", "cancelled"].includes(item.status || ""));
        const criticalCases = activeCases.filter(item => item.urgency === "alta" || item.urgency === "emergencia");
        const completed = services.filter(item => item.status === "completed").length;
        const healthScore = assets.length
            ? Math.round((assets.filter(item => healthOf(item) === "optimal").length / assets.length) * 100)
            : 100;
        const cost = logs.reduce((sum, item) => sum + (Number(item.cost) || 0), 0);
        return { activeCases: activeCases.length, criticalCases: criticalCases.length, completed, total: services.length, healthScore, cost };
    }, [assets, cases, logs, services]);

    async function saveTask() {
        if (!form.title.trim() || !form.description.trim()) {
            toast({ title: "Faltan datos", description: "Completa titulo y descripcion.", variant: "destructive" });
            return;
        }

        setSaving(true);
        try {
            await MaintenanceService.createServiceTask({
                requesterId: user?.id,
                unitId: user?.unitId,
                serviceType: form.service_type,
                title: form.title,
                description: form.description,
                scheduledDate: form.scheduled_date,
            });
        } catch (error) {
            setSaving(false);
            toast({
                title: "No se pudo crear",
                description: error instanceof Error ? error.message : "Intentalo nuevamente.",
                variant: "destructive",
            });
            return;
        }
        setSaving(false);

        toast({ title: "Tarea creada", description: "Quedo en la cola operativa.", variant: "success" });
        setShowTask(false);
        setForm({ title: "", description: "", service_type: "plomeria", scheduled_date: "" });
        loadData();
    }

    async function advanceService(item: MaintenanceServiceRow) {
        const nextStatus = item.status === 'pending' ? 'accepted'
            : item.status === 'accepted' ? 'awaiting_confirmation' : 'completed';
        try {
            await MaintenanceService.advanceService(item.id, nextStatus);
            await loadData();
        } catch (error) {
            toast({ title: 'No se pudo actualizar', description: error instanceof Error ? error.message : 'Intenta nuevamente.', variant: 'destructive' });
        }
    }

    async function updateCaseStatus(id: string, status: "in_progress" | "resolved" | "closed") {
        const previous = cases;
        setUpdatingCaseId(id);
        setCases(current => current.map(item => item.id === id ? { ...item, status } : item));
        try {
            await CocoCasesService.updateStatus(id, status);
            toast({
                title: "Caso actualizado",
                description: `Quedo ${statusLabel(status).toLowerCase()}.`,
                variant: "success",
            });
            await loadData();
        } catch (error) {
            setCases(previous);
            toast({
                title: "No se pudo actualizar el caso",
                description: error instanceof Error ? error.message : "Intentalo nuevamente.",
                variant: "destructive",
            });
        } finally {
            setUpdatingCaseId(null);
        }
    }

    function exportCsv() {
        const rows = [
            ["ID", "Tipo", "Estado", "Fecha", "Descripcion"],
            ...services.map(item => [item.id, serviceTypeOf(item), statusLabel(item.status), dateLabel(serviceDateOf(item)), `"${String(item.description || "").replace(/"/g, '""')}"`]),
        ];
        const blob = new Blob([rows.map(row => row.join(",")).join("\n")], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `mantenimiento_${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    }

    return (
        <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
            <header className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
                <div>
                    <Eyebrow className="mb-2">Operación técnica</Eyebrow>
                    <DisplayHeading size={32}>Mantenimiento</DisplayHeading>
                    <p className="mt-2 text-sm font-medium cc-text-secondary">Esta es la cola humana de mantenimiento: prioriza casos CoCo, solicitudes, activos y sensores hasta dejar evidencia de cierre. Agent Center automatiza acciones y auditoría; no reemplaza esta operación.</p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    <button onClick={() => setShowTask(true)} className="inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors" style={{ background: "var(--cc-copper)" }}>
                        <Plus className="h-4 w-4" />
                        Nueva tarea
                    </button>
                    <button onClick={exportCsv} className="inline-flex items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold cc-text-primary transition-colors hover:bg-[var(--cc-paper-warm)]" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                        <Download className="h-4 w-4 cc-text-secondary" />
                        Exportar
                    </button>
                </div>
            </header>

            <section className="rounded-2xl border" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                <div className="flex flex-col gap-4 border-b p-5 md:flex-row md:items-center md:justify-between" style={{ borderColor: "var(--cc-line)" }}>
                    <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}>
                            <Gauge className="h-5 w-5" />
                        </span>
                        <div>
                            <h2 className="font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)", fontSize: 19 }}>Pulso de la comunidad</h2>
                            <p className="text-sm font-medium cc-text-secondary">Salud global de activos y cola operativa.</p>
                        </div>
                    </div>
                    <div className="min-w-[220px]">
                        <div className="mb-1 flex items-center justify-between text-xs font-semibold cc-text-secondary">
                            <span>Salud de activos</span>
                            <span>{metrics.healthScore}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full" style={{ background: "var(--cc-paper-warm)" }}>
                            <div className="h-full rounded-full" style={{ width: `${metrics.healthScore}%`, background: "var(--cc-copper)" }} />
                        </div>
                    </div>
                </div>
                <div className="grid grid-cols-1 divide-y divide-[var(--cc-line)] sm:grid-cols-2 sm:divide-x sm:divide-[var(--cc-line)] md:grid-cols-4 md:divide-y-0">
                <Metric icon={<CoCoMark className="h-5 w-5" />} label="Casos CoCo activos" value={metrics.activeCases} tone="sage" detail={`${metrics.criticalCases} alta prioridad`} />
                <Metric icon={<Wrench className="h-5 w-5" />} label="Solicitudes cerradas" value={`${metrics.completed}/${metrics.total}`} tone="copper" detail="Ciclo mensual" />
                <Metric icon={<AlertTriangle className="h-5 w-5" />} label="Activos criticos" value={assets.filter(item => healthOf(item) === "critical").length} tone="amber" detail="Requieren seguimiento" />
                <Metric icon={<Activity className="h-5 w-5" />} label="Costo mantención" value={money(metrics.cost)} tone="ink" detail="Últimos registros" />
                </div>
            </section>

            <ModuleFlow
                title="De alerta a tarea cerrada"
                description="El flujo de mantenimiento debe convertir casos CoCo, solicitudes y sensores en una cola priorizada que termina con evidencia de cierre."
                statusLabel={`${metrics.activeCases} casos activos`}
                completedSteps={metrics.criticalCases > 0 ? 0 : services.some(item => item.status !== "completed") ? 2 : 4}
                currentStep={metrics.criticalCases > 0 ? 1 : services.some(item => item.status !== "completed") ? 3 : 4}
                primaryActionLabel={metrics.criticalCases > 0 ? "Revisar casos CoCo" : "Ir a cola operativa"}
                primaryActionHref="#cola-operativa"
                steps={[
                    "Detectar caso o activo critico",
                    "Crear tarea con responsable",
                    "Ejecutar y registrar avance",
                    "Cerrar con historial exportable",
                ]}
                outcome="Cierre esperado: cada mantencion queda con estado, fecha, responsable y trazabilidad para administracion y comite."
            />

            <nav className="flex gap-2 overflow-x-auto border-b" style={{ borderColor: "var(--cc-line)" }}>
                {[
                    ["operacion", "Operación"],
                    ["activos", "Activos"],
                    ["sensores", "Sensores"],
                ].map(([key, label]) => (
                    <button
                        key={key}
                        onClick={() => setActiveTab(key as typeof activeTab)}
                        className="whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold transition-colors"
                        style={activeTab === key
                            ? { borderColor: "var(--cc-copper)", color: "var(--cc-copper)" }
                            : { borderColor: "transparent", color: "var(--cc-ink-muted)" }}
                    >
                        {label}
                    </button>
                ))}
            </nav>

            {loading ? (
                <div className="flex h-80 items-center justify-center rounded-2xl border" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                    <Loader2 className="h-7 w-7 animate-spin" style={{ color: "var(--cc-copper)" }} />
                </div>
            ) : activeTab === "operacion" ? (
                <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
                    <section id="cola-operativa" className="space-y-4">
                        <SectionTitle icon={<CalendarDays className="h-5 w-5" />} title="Cola operativa" />
                        {services.map(item => (
                            <article key={item.id} className="rounded-2xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                                    <div className="min-w-0 space-y-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Badge>{serviceTypeOf(item)}</Badge>
                                            <Badge tone={item.status === "completed" ? "sage" : "copper"}>{statusLabel(item.status)}</Badge>
                                            <span className="text-xs font-bold cc-text-tertiary">{dateLabel(serviceDateOf(item))}</span>
                                        </div>
                                        <h3 className="font-semibold cc-text-primary">{item.description || "Solicitud técnica"}</h3>
                                    </div>
                                    <button onClick={() => advanceService(item)} className="inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold text-[var(--cc-paper)] disabled:opacity-40" style={{ background: "var(--cc-ink)" }} disabled={["completed", "cancelled"].includes(item.status || "") || (item.status === "awaiting_confirmation" && item.user_id !== user?.id)}>
                                        <CheckCircle2 className="h-4 w-4" />
                                        Cerrar
                                    </button>
                                </div>
                            </article>
                        ))}
                    </section>

                    <aside className="space-y-4">
                        <SectionTitle icon={<CoCoMark className="h-5 w-5" />} title="Casos detectados por CoCo" />
                        {cases.map(item => {
                            const busy = updatingCaseId === item.id;
                            const closed = ["resolved", "closed", "cancelled"].includes(item.status || "");
                            return (
                            <article key={item.id} className="rounded-2xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <div className="mb-3 flex items-center justify-between gap-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Badge tone={item.urgency === "alta" || item.urgency === "emergencia" ? "rose" : "copper"}>{item.urgency || "media"}</Badge>
                                        <Badge tone={closed ? "sage" : "ink"}>{statusLabel(item.status)}</Badge>
                                    </div>
                                    <span className="text-[10px] font-bold uppercase tracking-widest cc-text-tertiary">{item.unit_label || "Comunidad"}</span>
                                </div>
                                <h3 className="font-semibold cc-text-primary">{item.title || "Caso operativo"}</h3>
                                <p className="mt-2 line-clamp-2 text-sm font-medium cc-text-secondary">{item.source_message || item.category || "Sin detalle adicional."}</p>
                                {!closed && (
                                    <div className="mt-4 flex flex-wrap gap-2">
                                        {item.status !== "in_progress" && (
                                            <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() => updateCaseStatus(item.id, "in_progress")}
                                                className="inline-flex h-9 items-center justify-center rounded-full border px-3 text-[11px] font-semibold disabled:opacity-40"
                                                style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)", color: "var(--cc-ink)" }}
                                            >
                                                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "En curso"}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => updateCaseStatus(item.id, "resolved")}
                                            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-[var(--cc-paper)] disabled:opacity-40"
                                            style={{ background: "var(--cc-ink)" }}
                                        >
                                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                                            Resolver
                                        </button>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => updateCaseStatus(item.id, "closed")}
                                            className="inline-flex h-9 items-center justify-center rounded-full border px-3 text-[11px] font-semibold disabled:opacity-40"
                                            style={{ borderColor: "var(--cc-line)", color: "var(--cc-ink-muted)" }}
                                        >
                                            Cerrar
                                        </button>
                                    </div>
                                )}
                            </article>
                            );
                        })}
                    </aside>
                </div>
            ) : activeTab === "activos" ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {assets.map(asset => {
                        const health = healthOf(asset);
                        const healthStyle = health === "critical"
                            ? { background: "var(--cc-rose-tint)", color: "var(--cc-rose)" }
                            : health === "warning"
                                ? { background: "var(--cc-amber-tint)", color: "var(--cc-amber)" }
                                : { background: "var(--cc-sage-tint)", color: "var(--cc-sage)" };
                        return (
                            <article key={asset.id} className="rounded-2xl border p-6" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <div className="mb-6 flex items-start justify-between gap-4">
                                    <div className="flex h-12 w-12 items-center justify-center rounded-full" style={healthStyle}>
                                        {asset.category === "pump" ? <Droplets className="h-5 w-5" /> : asset.category === "electrical" ? <Zap className="h-5 w-5" /> : <Wrench className="h-5 w-5" />}
                                    </div>
                                    <Badge tone={health === "critical" ? "rose" : health === "warning" ? "amber" : "sage"}>{health}</Badge>
                                </div>
                                <h3 className="text-lg font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>{asset.name || "Activo tecnico"}</h3>
                                <p className="mt-1 text-sm font-bold cc-text-secondary">{asset.brand} {asset.model}</p>
                                <p className="mt-4 text-xs font-bold uppercase tracking-widest cc-text-tertiary">{asset.location || "Sin ubicación"}</p>
                                <div className="mt-5 flex items-center justify-between rounded-xl px-4 py-3" style={{ background: "var(--cc-paper-warm)" }}>
                                    <span className="text-xs font-bold cc-text-secondary">Próxima revisión</span>
                                    <span className="text-xs font-bold cc-text-primary">{dateLabel(asset.nextMaintenance)}</span>
                                </div>
                            </article>
                        );
                    })}
                </div>
            ) : (
                <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
                    {[
                        ["SN-AGUA-402", "Sensor de agua", "Depto 402", "98%", <Droplets key="d" className="h-5 w-5" />],
                        ["ASC-B-MOTOR", "Telemetria ascensor", "Torre B", "Online", <RadioTower key="r" className="h-5 w-5" />],
                        ["TAB-EMERG-01", "Tablero emergencia", "Sala electrica", "Revision", <Zap key="z" className="h-5 w-5" />],
                    ].map(([id, title, location, status, icon]) => (
                        <article key={String(id)} className="rounded-2xl border p-6" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                            <div className="mb-5 flex items-center justify-between">
                                <span className="flex h-11 w-11 items-center justify-center rounded-full" style={{ background: "var(--cc-sage-tint)", color: "var(--cc-sage)" }}>{icon}</span>
                                <span className="h-2.5 w-2.5 rounded-full" style={{ background: "var(--cc-sage)", boxShadow: "0 0 12px color-mix(in srgb, var(--cc-sage) 60%, transparent)" }} />
                            </div>
                            <h3 className="font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>{title}</h3>
                            <p className="mt-1 text-sm font-bold cc-text-secondary">{id}</p>
                            <div className="mt-5 flex items-center justify-between text-xs font-bold">
                                <span className="cc-text-tertiary">{location}</span>
                                <span style={{ color: "var(--cc-sage)" }}>{status}</span>
                            </div>
                        </article>
                    ))}
                </div>
            )}

            {showTask && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowTask(false)}>
                    <div className="w-full max-w-lg rounded-2xl border p-6" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }} onClick={event => event.stopPropagation()}>
                        <div className="mb-6 flex items-center justify-between">
                            <h2 className="text-xl font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>Nueva tarea</h2>
                            <button onClick={() => setShowTask(false)} className="rounded-full p-2 hover:bg-[var(--cc-paper-warm)]"><X className="h-5 w-5" /></button>
                        </div>
                        <div className="space-y-4">
                            <input value={form.title} onChange={event => setForm(prev => ({ ...prev, title: event.target.value }))} className="w-full rounded-xl border px-4 py-3 text-sm font-semibold outline-none focus:border-[var(--cc-copper)] focus:ring-2 focus:ring-[var(--cc-copper)]/15" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }} placeholder="Título" />
                            <textarea value={form.description} onChange={event => setForm(prev => ({ ...prev, description: event.target.value }))} className="h-28 w-full resize-none rounded-xl border px-4 py-3 text-sm font-semibold outline-none focus:border-[var(--cc-copper)] focus:ring-2 focus:ring-[var(--cc-copper)]/15" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }} placeholder="Descripción del trabajo" />
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <select value={form.service_type} onChange={event => setForm(prev => ({ ...prev, service_type: event.target.value }))} className="rounded-xl border px-4 py-3 text-sm font-semibold outline-none focus:border-[var(--cc-copper)]" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                                    {categories.map(category => <option key={category} value={category}>{category}</option>)}
                                </select>
                                <input type="date" value={form.scheduled_date} onChange={event => setForm(prev => ({ ...prev, scheduled_date: event.target.value }))} className="rounded-xl border px-4 py-3 text-sm font-semibold outline-none focus:border-[var(--cc-copper)]" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }} />
                            </div>
                            <button onClick={saveTask} disabled={saving} className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold text-[var(--cc-paper)] disabled:opacity-50" style={{ background: "var(--cc-ink)" }}>
                                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                                Crear tarea
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

function Metric({ icon, label, value, detail, tone }: { icon: React.ReactNode; label: string; value: React.ReactNode; detail: string; tone: "sage" | "copper" | "amber" | "ink" }) {
    const colors = {
        sage: { background: "var(--cc-sage-tint)", color: "var(--cc-sage)" },
        copper: { background: "var(--cc-copper-tint)", color: "var(--cc-copper)" },
        amber: { background: "var(--cc-amber-tint)", color: "var(--cc-amber)" },
        ink: { background: "var(--cc-paper-warm)", color: "var(--cc-ink)" },
    };

    return (
        <article className="p-5">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-full" style={colors[tone]}>{icon}</div>
            <p className="text-2xl font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>{value}</p>
            <p className="text-xs font-bold uppercase tracking-[0.14em] cc-text-secondary">{label}</p>
            <p className="mt-2 text-xs font-semibold cc-text-tertiary">{detail}</p>
        </article>
    );
}

function Badge({ children, tone = "ink" }: { children: React.ReactNode; tone?: "ink" | "copper" | "sage" | "rose" | "amber" }) {
    const colors = {
        ink: { background: "var(--cc-paper-warm)", color: "var(--cc-ink-muted)" },
        copper: { background: "var(--cc-copper-tint)", color: "var(--cc-copper)" },
        sage: { background: "var(--cc-sage-tint)", color: "var(--cc-sage)" },
        rose: { background: "var(--cc-rose-tint)", color: "var(--cc-rose)" },
        amber: { background: "var(--cc-amber-tint)", color: "var(--cc-amber)" },
    };

    return <span className="rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-[0.14em]" style={colors[tone]}>{children}</span>;
}

function SectionTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
    return (
        <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full cc-text-primary" style={{ background: "var(--cc-paper-warm)" }}>{icon}</span>
            <h2 className="text-lg font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>{title}</h2>
            <ArrowRight className="h-4 w-4" style={{ color: "var(--cc-ink-faint)" }} />
        </div>
    );
}
