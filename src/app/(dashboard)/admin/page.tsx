"use client";
import {CoCoFocus} from "@/components/home/CoCoFocus";
import {adminPriorities} from "@/lib/home/priorities";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
    AlertCircle,
    ArrowRight,
    Bell,
    Camera,
    CheckSquare,
    Coins,
    Sparkles,
    Users,
    Wrench,
} from "lucide-react";
import { AdminDashboardService, CommunityCoverService } from "@/lib/api";
import { useAuth } from "@/lib/authContext";
import type { AdminDashboardSummary } from "@/lib/types";
import { Button } from "@/components/cc/Button";
import { Eyebrow, DisplayHeading } from "@/components/cc/Eyebrow";
import { KpiCard } from "@/components/cc/KpiCard";
import { Tag } from "@/components/cc/Tag";
import { DATA_PALETTE, FoldedBar } from "@/components/cc/viz/FoldedBar";
import { BigDonut } from "@/components/cc/viz/ScoreDonut";
import { DotMatrix } from "@/components/cc/viz/DotMatrix";

function money(value: number) {
    if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
    return `$${value.toLocaleString("es-CL")}`;
}

function pct(numerator: number, denominator: number) {
    if (denominator <= 0) return 0;
    return Math.round((numerator / denominator) * 100);
}

export default function AdminDashboardPage() {
    const { user, updateUser } = useAuth();
    const [summary, setSummary] = useState<AdminDashboardSummary | null>(null);
    const [retry,refresh]=useState(0);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let mounted = true;

        async function loadSummary() {
            if (!user) return;
            setLoading(true);
            setSummary(null);
            try {
                const data = await AdminDashboardService.getSummary(user);
                if (mounted) setSummary(data);
            } catch {
                if (mounted) setSummary(null);
            } finally {
                if (mounted) setLoading(false);
            }
        }

        loadSummary();
        return () => {
            mounted = false;
        };
    }, [user,retry]);

    const data = summary;
    const residentsFilled = data ? Math.min(data.residentsActive, 96) : 0;
    const hasRequests = Boolean(data?.activeRequests.length);
    const buildingCoverSrc = user?.communityCoverPhotoUrl || "/edificio-malaga-patio.jpg";
    const customCover = Boolean(user?.communityCoverPhotoUrl && user.communityCoverPhotoUrl !== "/edificio-malaga-patio.jpg");
    const coverInput = useRef<HTMLInputElement>(null);
    const [coverBusy, setCoverBusy] = useState(false);
    const [coverError, setCoverError] = useState<string | null>(null);

    async function changeCover(file: File | undefined) {
        if (!file) return;
        setCoverBusy(true);
        setCoverError(null);
        try {
            updateUser({ communityCoverPhotoUrl: await CommunityCoverService.upload(file) });
        } catch (error) {
            setCoverError(error instanceof Error ? error.message : "No se pudo subir la foto.");
        } finally {
            setCoverBusy(false);
        }
    }

    async function resetCover() {
        setCoverBusy(true);
        setCoverError(null);
        try {
            await CommunityCoverService.reset();
            updateUser({ communityCoverPhotoUrl: undefined });
        } catch (error) {
            setCoverError(error instanceof Error ? error.message : "No se pudo quitar la foto.");
        } finally {
            setCoverBusy(false);
        }
    }
    const showWelcome = !loading && data?.residentsActive === 0;

    useEffect(() => {
        if (!showWelcome || !user?.id || !user.communityId || !data) return;
        const key = `coco:admin-welcome:${user.id}:${user.communityId}`;
        try {
            if (window.localStorage.getItem(key)) return;
        } catch {
            return;
        }
        const timer = window.setTimeout(() => {
            const community = user.communityName || "tu comunidad";
            window.dispatchEvent(new CustomEvent("coco:compose", {
                detail: {
                    greeting: `Hola, **${user.name || "administrador"}**. Soy **CoCo**. Bienvenido a **${community}**. Veo ${data.unitsTotal} unidades registradas y aún no hay residentes activos. ¿Comenzamos revisando lo que falta para poner en marcha la comunidad?`,
                    message: `Sí, CoCo. Revisa qué falta para poner en marcha ${community} y guíame paso a paso en una conversación. No inventes datos ni hagas cambios sin mostrármelos.`,
                },
            }));
            try { window.localStorage.setItem(key, "shown"); } catch { /* El saludo sigue disponible en esta visita. */ }
        }, 0);
        return () => window.clearTimeout(timer);
    }, [showWelcome, user?.id, user?.communityId, user?.communityName, user?.name, data]);

    function startCocoWelcome() {
        const community = user?.communityName || "mi comunidad";
        const units = data?.unitsTotal || 0;
        window.dispatchEvent(new CustomEvent("coco:compose", {
            detail: {
                message: `Soy administrador de ${community}. Estoy comenzando a usar ConviveConnect. Tenemos ${units} unidades registradas y todavía no hay residentes activos. Guíame en una conversación para poner en marcha la comunidad: comprueba qué está configurado, dime qué información falta y ayúdame con el siguiente paso. No inventes datos ni hagas cambios sin mostrarme lo que harás.`,
            },
        }));
    }

    return (
        <div className="space-y-6">
            <div className="relative min-h-[148px] overflow-hidden" style={{ borderRadius: 22 }}>
                <Image
                    src={buildingCoverSrc}
                    alt={`Foto de ${user?.communityName || 'tu comunidad'}`}
                    fill
                    priority
                    sizes="100vw"
                    className="object-cover"
                />
                <div
                    aria-hidden
                    className="absolute inset-0"
                    style={{ background: "linear-gradient(90deg, rgba(26,22,17,0.86) 0%, rgba(26,22,17,0.58) 42%, rgba(26,22,17,0.44) 100%)" }}
                />
                <div className="relative flex min-h-[148px] max-w-2xl flex-col justify-center px-5 pb-5 pt-16 sm:py-6 sm:pl-8 sm:pr-64 lg:pr-20" style={{ color: "var(--cc-paper)" }}>
                    <Eyebrow className="mb-3" style={{ color: "#FAF7F1" }}>Panel administrador</Eyebrow>
                    <DisplayHeading size={32} className="break-words" style={{ color: "#FAF7F1" }}>
                        {user?.communityName || 'Tu comunidad'}, <em style={{ color: "var(--cc-copper-soft)", fontStyle: "italic" }}>de un vistazo</em>
                    </DisplayHeading>
                </div>
                {/* La portada la ven también los residentes en su inicio. */}
                <div className="absolute right-4 top-4 flex flex-col items-end gap-2">
                    <div className="flex gap-2">
                        {customCover && (
                            <button type="button" onClick={() => void resetCover()} disabled={coverBusy}
                                className="rounded-lg px-3 py-1.5 text-xs font-semibold backdrop-blur"
                                style={{ background: "rgba(26,22,17,0.55)", color: "var(--cc-paper)" }}>
                                Quitar foto
                            </button>
                        )}
                        <button type="button" onClick={() => coverInput.current?.click()} disabled={coverBusy}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold backdrop-blur"
                            style={{ background: "rgba(26,22,17,0.55)", color: "var(--cc-paper)" }}>
                            <Camera size={14} /> {coverBusy ? "Subiendo…" : customCover ? "Cambiar foto" : "Poner foto del condominio"}
                        </button>
                    </div>
                    {coverError && <p className="rounded-lg px-2 py-1 text-xs" style={{ background: "rgba(26,22,17,0.7)", color: "var(--cc-paper)" }}>{coverError}</p>}
                    <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                        onChange={event => { void changeCover(event.target.files?.[0]); event.target.value = ""; }} />
                </div>
            </div>

            <CoCoFocus role="admin" items={data?adminPriorities(data):[]} status={loading?"loading":data?"ready":"error"} retry={()=>refresh(n=>n+1)}/>
            <Link href="/comunicaciones" className="inline-flex min-h-11 items-center gap-2 font-semibold text-copper"><Bell size={16} /> Comunicaciones</Link>
            {showWelcome && (
                <section className="flex flex-col gap-4 rounded-2xl border bg-paper p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: "var(--cc-line)" }}>
                    <div className="flex items-start gap-3">
                        <div className="rounded-xl p-2.5" style={{ background: "var(--cc-paper-warm)", color: "var(--cc-copper)" }}>
                            <Sparkles size={20} />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold cc-text-primary">Bienvenido a {user?.communityName || "tu comunidad"}</h2>
                            <p className="mt-1 max-w-2xl text-sm cc-text-secondary">
                                {data?.unitsTotal
                                    ? `Ya hay ${data.unitsTotal} unidades registradas. CoCo puede ayudarte a incorporar a las personas y preparar la operación de la comunidad.`
                                    : "CoCo puede ayudarte a crear las unidades e incorporar a las personas de tu comunidad."}
                            </p>
                        </div>
                    </div>
                    <button type="button" onClick={startCocoWelcome} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90" style={{ background: "var(--cc-copper)" }}>
                        Empezar con CoCo <ArrowRight size={16} />
                    </button>
                </section>
            )}

            {!loading && !data ? null : loading ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, index) => (
                        <div key={index} className="h-36 animate-pulse rounded-xl border bg-paper" style={{ borderColor: "var(--cc-line)" }} />
                    ))}
                </div>
            ) : (
                <>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <KpiCard
                            eyebrow="Residentes activos"
                            value={data?.residentsActive || 0}
                            sub={data?.unitsTotal ? `/ ${data.unitsTotal} unidades` : "sin unidades"}
                            trend={{ value: data?.quorumPct ? `${data.quorumPct}% cobertura` : "sin base", direction: data?.quorumPct && data.quorumPct >= 70 ? "up" : "neutral" }}
                            icon={<Users size={15} />}
                            tone="sage"
                        />
                        <KpiCard
                            eyebrow={`Cuotas pagadas · ${data?.billingPeriod || "última emisión"}`}
                            value={`${data?.collectionRate || 0}%`}
                            sub={data ? `${money(data.collectionCollected)} de ${money(data.collectionTarget)} emitidos, sin importar la fecha del pago` : "$0"}
                            trend={{ value: data?.collectionRate && data.collectionRate >= 90 ? "saludable" : "revisar", direction: data?.collectionRate && data.collectionRate >= 90 ? "up" : "neutral" }}
                            icon={<Coins size={15} />}
                            tone="copper"
                        />
                        <KpiCard
                            eyebrow="Solicitudes abiertas"
                            value={data?.openRequests || 0}
                            sub={`${data?.criticalRequests || 0} críticas`}
                            trend={{ value: `${data?.cocoCasesOpen || 0} casos CoCo`, direction: data?.criticalRequests ? "down" : "up" }}
                            icon={<Wrench size={15} />}
                            tone={data?.criticalRequests ? "rose" : "amber"}
                        />
                        <KpiCard
                            eyebrow="Quórum estimado"
                            value={`${data?.quorumPct || 0}%`}
                            sub="base de unidades"
                            trend={{ value: data?.quorumPct && data.quorumPct >= 75 ? "listo" : "faltan firmas", direction: data?.quorumPct && data.quorumPct >= 75 ? "up" : "neutral" }}
                            icon={<CheckSquare size={15} />}
                            tone="plum"
                        />
                    </div>

                    <div className="grid gap-4 xl:grid-cols-[1.35fr_0.85fr]">
                        <section className="rounded-xl border bg-paper p-5 shadow-sm" style={{ borderColor: "var(--cc-line)" }}>
                            <div className="mb-6 flex items-start justify-between gap-4">
                                <div>
                                    <Eyebrow className="mb-2">Recaudación mensual</Eyebrow>
                                    <h2 className="text-2xl cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>
                                        Cobranza vs. emitido
                                    </h2>
                                </div>
                                <Link href="/admin/finanzas" className="inline-flex items-center gap-1 text-xs font-semibold text-copper">
                                    Ver finanzas <ArrowRight size={13} />
                                </Link>
                            </div>
                            {data?.monthlyCollection.length ? (
                                <div className="flex h-64 items-end gap-4 rounded-lg bg-paper-warm p-5" style={{ border: "1px solid var(--cc-line)" }}>
                                    {data.monthlyCollection.map((month) => {
                                        const collectedPct = pct(month.collected, month.target);
                                        return (
                                            <div key={month.label} className="flex h-full flex-1 flex-col justify-end gap-2">
                                                <div className="flex min-h-0 flex-1 items-end">
                                                    <FoldedBar pct={collectedPct} color={DATA_PALETTE.copper} orientation="vertical" />
                                                </div>
                                                <div className="text-center font-mono text-[10px] uppercase cc-text-tertiary">{month.label}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <EmptyDashboardState title="Sin recaudación visible" detail="Cuando existan gastos comunes emitidos, el gráfico se completará automáticamente." />
                            )}
                        </section>

                        <section className="rounded-xl border bg-paper p-5 shadow-sm" style={{ borderColor: "var(--cc-line)" }}>
                            <Eyebrow className="mb-2">Estado operativo</Eyebrow>
                            <h2 className="mb-5 text-2xl cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>
                                Salud de la comunidad
                            </h2>
                            <BigDonut
                                value={`${data?.assetsOptimalPct || 0}%`}
                                label="Activos óptimos"
                                sub={`${data?.openRequests || 0} solicitudes abiertas`}
                                color={DATA_PALETTE.green}
                                pct={data?.assetsOptimalPct || 0}
                            />
                            <div className="mt-6 rounded-lg bg-paper-warm p-4" style={{ border: "1px solid var(--cc-line)" }}>
                                <div className="mb-3 flex items-center justify-between">
                                    <span className="text-xs font-semibold cc-text-primary">Cobertura residencial</span>
                                    <span className="font-mono text-xs cc-text-secondary">{data?.residentsActive || 0}/{data?.unitsTotal || 0}</span>
                                </div>
                                <DotMatrix rows={4} cols={24} filled={residentsFilled} color={DATA_PALETTE.green} dotSize={6} gap={5} />
                            </div>
                        </section>
                    </div>

                    <div className="grid gap-4 xl:grid-cols-3">
                        <section className="rounded-xl border bg-paper p-5 shadow-sm xl:col-span-1" style={{ borderColor: "var(--cc-line)" }}>
                            <Eyebrow className="mb-2">Por categoría</Eyebrow>
                            <h2 className="mb-5 text-2xl cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>
                                Gasto común
                            </h2>
                            {data?.expenseCategories.length ? (
                                <div className="space-y-4">
                                    {data.expenseCategories.map((category) => (
                                        <div key={category.label}>
                                            <div className="mb-2 flex items-center justify-between gap-3">
                                                <span className="truncate text-sm cc-text-primary">{category.label}</span>
                                                <span className="font-mono text-xs cc-text-secondary">{money(category.amount)}</span>
                                            </div>
                                            <FoldedBar pct={pct(category.amount, data.collectionTarget)} color={category.color} orientation="horizontal" thickness={9} rounded={999} />
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <EmptyDashboardState title="Sin desglose" detail="El detalle aparece cuando los gastos comunes incluyen ítems." compact />
                            )}
                        </section>

                        <section className="rounded-xl border bg-paper p-5 shadow-sm xl:col-span-1" style={{ borderColor: "var(--cc-line)" }}>
                            <Eyebrow className="mb-2">Solicitudes activas</Eyebrow>
                            <h2 className="mb-5 text-2xl cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>
                                Cola operacional
                            </h2>
                            {hasRequests ? (
                                <div className="space-y-3">
                                    {data?.activeRequests.map((request, index) => (
                                        <Link
                                            key={`${request.title}-${index}`}
                                            href="/admin/mantenimiento"
                                            className="flex items-start gap-3 rounded-lg border bg-paper-warm p-3 transition-colors hover:bg-paper"
                                            style={{ borderColor: "var(--cc-line)" }}
                                        >
                                            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-copper" />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-semibold cc-text-primary">{request.title}</span>
                                                <span className="mt-1 line-clamp-2 block text-xs leading-5 cc-text-secondary">{request.detail}</span>
                                            </span>
                                            <Tag tone={request.tone} size="sm">{request.status}</Tag>
                                        </Link>
                                    ))}
                                </div>
                            ) : (
                                <EmptyDashboardState title="Sin solicitudes abiertas" detail="La operación no registra tareas pendientes relevantes." compact />
                            )}
                        </section>

                        <section className="relative overflow-hidden rounded-xl border bg-ink p-5 text-paper shadow-sm xl:col-span-1" style={{ borderColor: "rgba(250,247,241,0.08)" }}>
                            <div
                                aria-hidden
                                className="absolute -right-16 -top-20 h-56 w-56 rounded-full"
                                style={{ background: "radial-gradient(circle, rgba(156, 86, 54,0.35), transparent 62%)" }}
                            />
                            <div className="relative">
                                <div className="mb-5 flex items-center justify-between">
                                    <Tag tone="ink" solid dot>Asamblea</Tag>
                                    <Sparkles size={16} color="var(--cc-copper-soft)" />
                                </div>
                                <h2 className="text-3xl leading-none" style={{ fontFamily: "var(--cc-font-display)" }}>
                                    Quórum para la próxima decisión
                                </h2>
                                <p className="mt-3 text-sm leading-6 text-[rgba(250,247,241,0.72)]">
                                    CoCo puede preparar convocatoria, recordatorios y resumen de votos para acelerar la participación.
                                </p>
                                <div className="mt-6">
                                    <div className="mb-2 flex items-center justify-between text-xs text-[rgba(250,247,241,0.68)]">
                                        <span>Participación estimada</span>
                                        <span className="font-mono">{data?.quorumPct || 0}%</span>
                                    </div>
                                    <FoldedBar pct={data?.quorumPct || 0} color={DATA_PALETTE.copper} orientation="horizontal" thickness={12} rounded={999} />
                                </div>
                                <Link href="/votaciones" className="mt-6 inline-flex">
                                    <Button variant="copper" size="sm">
                                        Gestionar votación <ArrowRight size={14} />
                                    </Button>
                                </Link>
                            </div>
                        </section>
                    </div>

                    <section className="rounded-xl border bg-paper p-5 shadow-sm" style={{ borderColor: "var(--cc-line)" }}>
                        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                                <Eyebrow className="mb-2">Uso de amenidades</Eyebrow>
                                <h2 className="text-2xl cc-text-primary" style={{ fontFamily: "var(--cc-font-display)" }}>
                                    Reservas y capacidad
                                </h2>
                            </div>
                            <Link href="/amenities" className="inline-flex items-center gap-1 text-xs font-semibold text-copper">
                                Gestionar espacios <ArrowRight size={13} />
                            </Link>
                        </div>
                        {!data?.amenityUsage?.length ? (
                            <EmptyDashboardState
                                title="Aún no hay espacios comunes"
                                detail="Crea los espacios de la comunidad (quincho, piscina, muelle, sede) en Gestionar espacios para que los residentes puedan reservarlos."
                            />
                        ) : (
                        <div className="grid gap-3 md:grid-cols-3">
                            {(data?.amenityUsage || []).map((item, index) => (
                                <div key={item.label} className="rounded-lg bg-paper-warm p-4" style={{ border: "1px solid var(--cc-line)" }}>
                                    <div className="mb-3 flex items-center justify-between">
                                        <span className="text-sm font-semibold cc-text-primary">{item.label}</span>
                                        <span className="font-mono text-xs cc-text-secondary">{item.collected}</span>
                                    </div>
                                    <FoldedBar
                                        pct={pct(item.collected, item.target)}
                                        color={[DATA_PALETTE.green, DATA_PALETTE.blue, DATA_PALETTE.yellow][index] || DATA_PALETTE.copper}
                                        orientation="horizontal"
                                        thickness={10}
                                        rounded={999}
                                    />
                                </div>
                            ))}
                        </div>
                        )}
                    </section>
                </>
            )}
        </div>
    );
}

function EmptyDashboardState({ title, detail, compact = false }: { title: string; detail: string; compact?: boolean }) {
    return (
        <div className="flex items-start gap-3 rounded-lg border bg-paper-warm p-4" style={{ borderColor: "var(--cc-line)" }}>
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-copper" />
            <div>
                <p className="text-sm font-semibold cc-text-primary">{title}</p>
                <p className={`${compact ? "mt-1 text-xs" : "mt-2 text-sm"} leading-5 cc-text-secondary`}>{detail}</p>
            </div>
        </div>
    );
}
