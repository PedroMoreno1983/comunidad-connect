"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { useAuth } from "@/lib/authContext";
import { useProductCapabilities } from "@/hooks/useProductCapabilities";
import { UnitPending } from "@/components/resident/UnitPending";
import { HomeService } from "@/lib/api";
import type { ResidentHomeQuickActionProps, ResidentHomeSummary } from "@/lib/types";
import { Bell, ChevronRight, ArrowRight, Sparkles, BellRing, Bot, CalendarCheck, Wrench, QrCode, Megaphone, Zap } from "lucide-react";
import { Brand } from "@/components/cc/Brand";
import { Eyebrow } from "@/components/cc/Eyebrow";
import { Tag } from "@/components/cc/Tag";
import { Button } from "@/components/cc/Button";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { NextUpCard } from "@/components/home/NextUpCard";
import { PersonalHome } from "@/components/home/PersonalHome";
import { NeighborHome } from "@/components/home/NeighborHome";
import { todayInChile } from "@/lib/finance/chileDates";
import type { ResidentNextUp } from "@/lib/home/types";

export default function HomePage() {
    const { user } = useAuth();
    const capabilities = useProductCapabilities();
    const router = useRouter();
    const [summaryStatus, setSummaryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [statsData, setStatsData] = useState<ResidentHomeSummary>({
        pendingExpensesCount: 0,
        pendingExpensesAmount: 0,
        bookingsCount: 0,
        recentAnnouncement: null,
    });
    const [nextUp, setNextUp] = useState<ResidentNextUp | null>(null);

    // ── Role Redirects ──
    useEffect(() => {
        if (user) {
            if (user.role === "admin") {
                router.replace("/admin");
            } else if (user.role === "concierge") {
                router.replace("/concierge");
            }
        }
    }, [user, router]);

    // ── Fetch Resident Data ──
    useEffect(() => {
        if (!user?.communityId || user.role !== "resident") return;
        // Modo vecino: el inicio no muestra gastos ni reservas; no hace falta pedirlos.
        if (user.communityManaged === false || user.residenceVerified === false) return;

        let active = true;
        const fetchData = async () => {
            setSummaryStatus('loading');
            try {
                const home = await HomeService.getResidentHome(user);
                if (!active) return;
                setStatsData(home.summary);
                setNextUp(home.nextUp);
                setSummaryStatus('ready');
            } catch (err) {
                console.error("Error fetching resident home data:", err);
                if (active) setSummaryStatus('error');
            }
        };

        fetchData();
        return () => { active = false; };
    }, [user]);

    if (!user || user.role !== "resident") return null;
    if (!user.communityId) return <PersonalHome name={user.name} />;

    // Modo vecino o esperando validación: el inicio de abajo (gastos, reservas,
    // visitas) lleva a pantallas que todavía no existen para esta persona.
    const pendingValidation = user.communityManaged !== false && user.residenceVerified === false;
    if (user.communityManaged === false || pendingValidation) {
        const name = user.name || "";
        return (
            <ErrorBoundary name="Inicio modo vecino">
                <NeighborHome
                    firstName={name ? name.split(" ")[0] : "vecino"}
                    buildingName={user.communityName || "tu comunidad"}
                    pendingValidation={pendingValidation}
                    initials={name ? name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase() : "U"}
                />
            </ErrorBoundary>
        );
    }

    if (summaryStatus !== 'ready') {
        return <div className="mx-auto max-w-md px-5 py-20" role={summaryStatus === 'error' ? 'alert' : 'status'}>{summaryStatus === 'error' ? 'No pudimos verificar tu resumen. Vuelve a cargar la página para consultar tu saldo.' : 'Cargando tu resumen…'}</div>;
    }

    const firstName = user.name ? user.name.split(" ")[0] : "vecino";
    const initials = user.name
        ? user.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()
        : "U";
    const buildingCoverSrc = user.communityCoverPhotoUrl || "/edificio-malaga-patio.jpg";

    const dateToday = new Date().toLocaleDateString("es-CL", {
        weekday: "long",
        day: "numeric",
        month: "long",
    });

    return (
        <ErrorBoundary name="Resident Home Screen">
            <div className="mx-auto max-w-7xl px-5 pb-10 pt-4 sm:px-8 lg:px-10">
                {/* Top bar */}
                <div className="mb-6 flex items-center justify-between pt-1">
                    <div className="flex items-center gap-2.5">
                        <Brand size={16} withMark />
                    </div>
                    <div className="flex gap-2">
                        <Link
                            href="/feed"
                            aria-label="Ver comunicaciones"
                            className="grid place-items-center relative cursor-pointer"
                            style={{ width: 36, height: 36, borderRadius: 12, border: "1px solid var(--cc-line)", background: "transparent" }}
                        >
                            <Bell size={16} />
                            {statsData.recentAnnouncement && (
                                <span
                                    className="absolute"
                                    style={{
                                        top: 9, right: 9,
                                        width: 6, height: 6,
                                        borderRadius: 999, background: "var(--cc-copper)",
                                    }}
                                />
                            )}
                        </Link>
                        <Link
                            href="/profile"
                            className="grid place-items-center font-mono text-[12px] font-semibold text-ink"
                            style={{ width: 36, height: 36, borderRadius: 12, border: "1px solid var(--cc-line)", background: "transparent" }}
                        >
                            {initials}
                        </Link>
                    </div>
                </div>

                {/* Immersive resident cover */}
                <section className="relative min-h-[360px] overflow-hidden sm:min-h-[400px]" style={{ borderRadius: 26, background: "var(--cc-carbon)" }}>
                    <Image
                        src={buildingCoverSrc}
                        alt="Foto de tu comunidad"
                        fill
                        priority
                        sizes="(min-width: 1280px) 1216px, 100vw"
                        className="object-cover"
                    />
                    <div
                        aria-hidden
                        className="absolute inset-0"
                        style={{ background: "linear-gradient(90deg, rgba(20,17,13,0.92) 0%, rgba(20,17,13,0.68) 48%, rgba(20,17,13,0.18) 100%)" }}
                    />
                    <div className="relative flex min-h-[360px] flex-col justify-between p-7 sm:min-h-[400px] sm:p-10 lg:p-12" style={{ color: "#FAF7F1" }}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <Eyebrow style={{ color: "rgba(244,239,230,0.74)" }}>{dateToday}</Eyebrow>
                            {user.unitName && (
                                <span className="rounded-full border px-3 py-1.5 text-[11px] font-medium" style={{ borderColor: "rgba(244,239,230,0.3)", background: "rgba(20,17,13,0.35)" }}>
                                    {user.unitName}
                                </span>
                            )}
                        </div>

                        <div className="max-w-2xl">
                            <p className="mb-3 text-[12px] font-semibold uppercase tracking-[0.2em]" style={{ color: "var(--cc-copper-soft)" }}>Tu día en comunidad</p>
                            <h1 className="text-[44px] leading-[0.96] tracking-[-0.03em] sm:text-[62px]" style={{ fontFamily: "var(--cc-font-display)" }}>
                                Hola, <em style={{ color: "var(--cc-copper-soft)", fontStyle: "italic" }}>{firstName}.</em>
                            </h1>
                            <p className="mt-4 max-w-xl text-[14px] leading-6" style={{ color: "rgba(244,239,230,0.78)" }}>
                                Revisa lo urgente, resuelve lo cotidiano y sigue conectado con tu comunidad.
                            </p>
                            <div className="mt-6 flex flex-wrap gap-2">
                                <span className="rounded-full px-3 py-2 text-[11px] font-medium" style={{ background: "rgba(244,239,230,0.14)" }}>
                                    {statsData.bookingsCount} {statsData.bookingsCount === 1 ? "reserva activa" : "reservas activas"}
                                </span>
                                {user.unitId && <span className="rounded-full px-3 py-2 text-[11px] font-medium" style={{ background: statsData.pendingExpensesCount > 0 ? "rgba(190,105,69,0.82)" : "rgba(105,135,84,0.78)" }}>
                                    {statsData.pendingExpensesCount > 0 ? `${statsData.pendingExpensesCount} ${statsData.pendingExpensesCount === 1 ? "pago pendiente" : "pagos pendientes"}` : "Pagos al día"}
                                </span>}
                            </div>
                        </div>
                    </div>
                </section>

                {/* Lo próximo a la vista */}
                {user.unitId && nextUp && (
                    <ErrorBoundary name="Lo próximo a la vista">
                        <NextUpCard nextUp={nextUp} today={todayInChile()} />
                    </ErrorBoundary>
                )}

                {/* Primary resident actions */}
                <section className="mt-5">
                    <div className="mb-3 flex items-center justify-between">
                        <Eyebrow>¿Qué necesitas hacer?</Eyebrow>
                        <span className="text-[11px]" style={{ color: "var(--cc-ink-tertiary)" }}>Accesos directos</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
                        <QuickAction href="/resident/servicios" icon={<Zap size={19} />} title="Cuentas" detail="Luz, agua y más" />
                        <QuickAction href="/amenities" icon={<CalendarCheck size={19} />} title="Reservar" detail="Espacios comunes" />
                        <QuickAction href="/resident/invitations" icon={<QrCode size={19} />} title="Invitar" detail="Generar acceso" />
                        <QuickAction href="/services" icon={<Wrench size={19} />} title="Solicitar" detail="Servicios para tu hogar" />
                        <QuickAction href="/feed" icon={<Megaphone size={19} />} title="Informarme" detail="Comunicaciones" />
                    </div>
                </section>

                <div className="mt-7 grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(340px,0.85fr)]">

                {!user.unitId ? <UnitPending /> : (
                <div
                    className="relative overflow-hidden p-6 sm:p-8"
                    style={{ borderRadius: 22, background: "var(--cc-ink)", color: "var(--cc-paper)" }}
                >
                    <div
                        aria-hidden
                        style={{
                            position: "absolute", top: -20, right: -30,
                            width: 180, height: 180, borderRadius: "50%",
                            background: "radial-gradient(circle, rgba(156, 86, 54,0.35) 0%, transparent 60%)",
                        }}
                    />
                    <div className="relative mb-5 flex items-start justify-between">
                        <div>
                            <Eyebrow style={{ color: "rgba(244,239,230,0.55)", marginBottom: 10 }}>Gasto común</Eyebrow>
                            <div style={{ fontSize: 13, color: "rgba(244,239,230,0.75)" }}>
                            {statsData.pendingExpensesCount > 0
                                ? `${statsData.pendingExpensesCount} ${statsData.pendingExpensesCount === 1 ? "cobro pendiente" : "cobros pendientes"}`
                                : "Al día · sin deuda"}
                            </div>
                        </div>
                        <Tag tone="ink" solid dot={statsData.pendingExpensesCount > 0}>
                            {statsData.pendingExpensesCount > 0 ? "Por pagar" : "Al día"}
                        </Tag>
                    </div>

                    <div className="relative mb-6 flex items-baseline gap-1.5">
                        <span style={{ fontSize: 14, color: "rgba(244,239,230,0.6)" }}>$</span>
                        <span style={{ fontFamily: "var(--cc-font-display)", fontSize: 54, lineHeight: 1, letterSpacing: "-0.02em" }}>
                            {statsData.pendingExpensesAmount.toLocaleString("es-CL")}
                        </span>
                        <span className="font-mono ml-1.5" style={{ fontSize: 11, color: "rgba(244,239,230,0.5)" }}>CLP</span>
                    </div>

                    <Link href="/expenses">
                        <Button variant="copper" size="lg" block>
                            {statsData.pendingExpensesCount > 0 && capabilities.onlinePayments ? "Pagar ahora" : "Ver gastos"} <ArrowRight size={16} />
                        </Button>
                    </Link>
                </div>
                )}

                <div className="space-y-5">

                {/* Latest community update */}
                <div>
                <Eyebrow className="mb-3">Lo último en tu comunidad</Eyebrow>
                {statsData.recentAnnouncement && (
                    <Link
                        href="/feed"
                        className="flex gap-3 items-start bg-paper border rounded-xl"
                        style={{ borderColor: "var(--cc-line)", borderRadius: 18, padding: 16 }}
                    >
                        <div
                            className="grid place-items-center shrink-0"
                            style={{ width: 36, height: 36, borderRadius: 10, background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}
                        >
                            <BellRing size={16} />
                        </div>
                        <div className="flex-1 min-w-0 text-left">
                            <div className="flex items-center gap-2 mb-1">
                                <Tag tone="copper" size="sm">{statsData.recentAnnouncement.category}</Tag>
                                <span className="font-mono" style={{ fontSize: 10, color: "var(--cc-ink-tertiary)" }}>{statsData.recentAnnouncement.time}</span>
                            </div>
                            <div style={{ fontSize: 14, lineHeight: 1.35, fontWeight: 500, color: "var(--cc-ink)" }}>{statsData.recentAnnouncement.title}</div>
                            <div style={{ fontSize: 12, color: "var(--cc-ink-muted)", marginTop: 4, lineHeight: 1.4 }} className="line-clamp-2">
                                {statsData.recentAnnouncement.content}
                            </div>
                        </div>
                        <ChevronRight size={16} color="var(--cc-ink-faint)" className="shrink-0 self-center" />
                    </Link>
                )}
                {!statsData.recentAnnouncement && (
                    <div className="border p-5 text-[13px]" style={{ borderColor: "var(--cc-line)", borderRadius: 18, color: "var(--cc-ink-muted)" }}>
                        No hay comunicaciones nuevas por ahora.
                    </div>
                )}
                </div>

                {/* CoCo resident assistant */}
                <Link
                    href="/chat"
                    className="block border bg-paper"
                    style={{
                        borderColor: "var(--cc-line-strong)",
                        borderRadius: 18,
                        padding: 18,
                    }}
                >
                    <div className="flex items-start gap-3">
                        <div className="grid shrink-0 place-items-center" style={{ width: 40, height: 40, borderRadius: 13, background: "var(--cc-carbon)", color: "var(--cc-copper-soft)" }}>
                            <Bot size={18} />
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-3">
                                <div className="text-[14px] font-semibold cc-text-primary">Resuélvelo con CoCo</div>
                                <ChevronRight size={16} color="var(--cc-ink-faint)" />
                            </div>
                            <p className="mt-1.5 text-[12px] leading-5 cc-text-secondary">
                                Revisa cobros, reserva espacios, registra visitas o abre una solicitud.
                            </p>
                            <div className="mt-3 flex items-center gap-2 text-[11px] font-semibold" style={{ color: "var(--cc-copper)" }}>
                                <Sparkles size={13} /> Hablar con CoCo
                            </div>
                        </div>
                    </div>
                </Link>
                </div>
                </div>
            </div>
        </ErrorBoundary>
    );
}

function QuickAction({ href, icon, title, detail }: ResidentHomeQuickActionProps) {
  return (
    <Link
      href={href}
      className="group flex min-h-[104px] flex-col justify-between border bg-paper p-4 transition-all hover:-translate-y-0.5 hover:shadow-sm"
      style={{ borderColor: "var(--cc-line)", borderRadius: 18 }}
    >
      <div className="flex items-start justify-between">
        <div className="grid place-items-center" style={{ width: 36, height: 36, borderRadius: 11, background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}>{icon}</div>
        <ArrowRight size={15} color="var(--cc-ink-faint)" className="transition-transform group-hover:translate-x-0.5" />
      </div>
      <div>
        <div className="text-[13px] font-semibold" style={{ color: "var(--cc-ink)" }}>{title}</div>
        <div className="mt-1 text-[11px]" style={{ color: "var(--cc-ink-tertiary)" }}>{detail}</div>
      </div>
    </Link>
  );
}
