"use client";

import { residentPolls } from "@/lib/residentPolls";
import { watchPolls } from "@/lib/watchPolls";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PollCard } from "@/components/polls/PollCard";
import { PollManager } from "@/components/admin/PollManager";
import { PollsService } from "@/lib/api";
import { useAuth } from "@/lib/authContext";
import { useToast } from "@/components/ui/Toast";
import { BarChart3, CalendarDays, CheckCircle2, Users, Vote } from "lucide-react";
import type { PollVoteRecord, PollWithVoteState, SupabasePollRow } from "@/lib/types";
import { EmptyState } from "@/components/ui/EmptyState";
import { DisplayHeading, Eyebrow } from "@/components/cc/Eyebrow";
import { Tag } from "@/components/cc/Tag";
import { Skeleton } from "@/components/ui/Skeleton";

const normalizeStatus = (status?: string | null): PollWithVoteState["status"] =>
    status === "closed" ? "closed" : "active";

const normalizeCategory = (category?: string | null): PollWithVoteState["category"] => {
    if (category === "maintenance" || category === "rules" || category === "other") return category;
    return "community";
};

const mapSupabasePoll = (pollData: SupabasePollRow, userVotesArray: PollVoteRecord[]): PollWithVoteState => {
    const totalVotes = pollData.votes?.length || 0;
    const rawOptions = pollData.options || pollData.poll_options || [];
    const optionsWithCounts = rawOptions.map((opt) => {
        const votesForOption = (pollData.votes || []).filter((v) => v.option_id === opt.id).length;
        return {
            id: opt.id,
            text: opt.text || opt.label || "Opcion",
            votes: votesForOption,
        };
    });
    const userVote = userVotesArray.find(v => v.poll_id === pollData.id);

    return {
        id: pollData.id,
        title: pollData.title,
        description: pollData.description || "",
        endDate: pollData.end_date || new Date().toISOString(),
        status: normalizeStatus(pollData.status),
        category: normalizeCategory(pollData.category),
        totalVotes,
        options: optionsWithCounts,
        createdAt: pollData.created_at || new Date().toISOString(),
        hasVotedInit: Boolean(userVote),
        votedOptionId: userVote?.option_id || null,
    };
};

export default function VotacionesPage() {
    const { user } = useAuth();
    // Votaciones unificadas: el administrador ve el módulo de GESTIÓN (crear,
    // gestionar y ver resultados) en la misma ruta. El residente ve el módulo
    // de participación (votar). Antes esto vivía separado en /admin/votaciones.
    if (user?.role === "admin") {
        return (
            <div className="mx-auto max-w-7xl space-y-7 px-4 py-6 sm:px-6 sm:py-8">
                <header className="border-b pb-6" style={{ borderColor: "var(--cc-line)" }}>
                    <Eyebrow>Participación comunitaria</Eyebrow>
                    <DisplayHeading size={32} className="mt-2">Gestión de votaciones</DisplayHeading>
                    <p className="mt-2 max-w-3xl text-sm leading-6 font-medium cc-text-secondary">
                        Crea consultas formales, publícalas para los residentes y revisa los resultados agregados. Todo desde un solo lugar.
                    </p>
                </header>
                <PollManager />
            </div>
        );
    }

    return <ResidentVoting key={JSON.stringify([user?.communityId, user?.id])} userId={user?.id} />;
}

function ResidentVoting({ userId }: { userId?: string }) {
    const { toast } = useToast();
    const [polls, setPolls] = useState<PollWithVoteState[]>([]);
    const [now, setNow] = useState(() => Date.now());
    const [loading, setLoading] = useState(true);
    const revision = useRef(0);
    const { activePolls, closedPolls, nextChange } = useMemo(() => residentPolls(polls, now), [polls, now]);

    useEffect(() => {
        if (!Number.isFinite(nextChange)) return;
        const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, nextChange - Date.now()));
        return () => window.clearTimeout(timer);
    }, [nextChange, now]);

    const stats = useMemo(() => {
        const totalActiveVotes = activePolls.reduce((sum, poll) => sum + poll.totalVotes, 0);
        const pendingVotes = activePolls.filter(poll => !poll.hasVotedInit).length;
        const closingSoon = activePolls.filter(poll => {
            const daysLeft = Math.ceil((new Date(poll.endDate).getTime() - now) / (1000 * 60 * 60 * 24));
            return daysLeft <= 3;
        }).length;
        return { totalActiveVotes, pendingVotes, closingSoon };
    }, [activePolls, now]);

    const featuredPoll = useMemo(() => {
        const pending = activePolls.filter(poll => !poll.hasVotedInit);
        const pool = pending.length > 0 ? pending : activePolls;
        return [...pool].sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime())[0] || null;
    }, [activePolls]);

    const featuredDaysLeft = featuredPoll
        ? Math.max(0, Math.ceil((new Date(featuredPoll.endDate).getTime() - now) / (1000 * 60 * 60 * 24)))
        : 0;

    const loadPolls = useCallback(async () => {
        if (!userId) return;
        const request = ++revision.current;
        try {
            const [active, closed] = await Promise.all([
                PollsService.getActivePolls(),
                PollsService.getClosedPolls(),
            ]);

            const activeRows = (active || []) as SupabasePollRow[];
            const closedRows = (closed || []) as SupabasePollRow[];
            const pollIds = [...activeRows, ...closedRows].map(poll => poll.id);
            const validUserVotes = await PollsService.getUserVotes(pollIds, userId);

            if (request !== revision.current) return;
            setPolls([
                ...activeRows.map(poll => mapSupabasePoll(poll, validUserVotes)),
                ...closedRows.map(poll => mapSupabasePoll({ ...poll, status: "closed" }, validUserVotes)),
            ]);
            setNow(Date.now());
        } catch (error: unknown) {
            console.error("Error loading polls:", error);
        } finally {
            if (request === revision.current) setLoading(false);
        }
    }, [userId]);

    useEffect(() => {
        if (!userId) return;
        return watchPolls(async () => {
            setNow(Date.now());
            await loadPolls();
        });
    }, [userId, loadPolls]);

    const handleVote = async (pollId: string, optionId: string) => {
        if (!userId) return;
        try {

            await PollsService.submitVote(pollId, optionId, userId);
            await loadPolls();
            toast({ title: "Tu voto quedó registrado", description: "Gracias por participar en tu comunidad.", variant: "success" });
        } catch (error: unknown) {
            console.error("Error voting:", error);
            const errorCode = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
            if (errorCode === "23505") {
                toast({ title: "Ya has votado", description: "Solo puedes emitir un voto por consulta.", variant: "destructive" });
            } else {
                const errorMessage = error instanceof Error ? error.message : "Hubo un problema de conexión.";
                toast({ title: "Error al registrar el voto", description: errorMessage, variant: "destructive" });
            }
            throw error;
        }
    };

    if (loading) {
        return (
            <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6" aria-label="Cargando votaciones">
                <Skeleton className="h-24 w-full" />
                <div className="grid gap-5 lg:grid-cols-2">
                    <Skeleton className="h-72 w-full" />
                    <Skeleton className="h-72 w-full" />
                </div>
            </div>
        );
    }

    return (
        <div className="mx-auto max-w-6xl space-y-7 px-4 py-8 sm:px-6">
            <header className="flex flex-col justify-between gap-5 border-b border-subtle pb-6 lg:flex-row lg:items-end">
                <div>
                    <Eyebrow>Participación comunitaria</Eyebrow>
                    <DisplayHeading size={36} className="mt-2">
                        Centro de <em className="text-italic-serif text-brand-600">votación</em>
                    </DisplayHeading>
                    <p className="mt-2 max-w-3xl text-sm leading-6 cc-text-secondary">
                        Revisa las consultas abiertas de tu comunidad, emite tu voto y consulta resultados históricos de forma ordenada.
                    </p>
                </div>
                <div className="rounded-xl border border-subtle bg-surface p-4 shadow-sm">
                    <p className="text-xs font-bold uppercase tracking-[0.12em] cc-text-secondary">Estado actual</p>
                    <div className="mt-2 flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-brand-600 animate-pulse" />
                        <span className="text-sm font-semibold cc-text-primary">
                            {stats.pendingVotes === 0
                                ? "No tienes votaciones pendientes"
                                : stats.pendingVotes === 1
                                    ? "Tienes 1 votación pendiente"
                                    : `Tienes ${stats.pendingVotes} votaciones pendientes`}
                        </span>
                    </div>
                </div>
            </header>

            {/* Featured Poll Callout — built entirely from real poll data, no fake countdown/documents */}
            {featuredPoll && (
                <div className="rounded-xl border border-subtle bg-surface p-6 shadow-sm overflow-hidden relative">
                    <div className="absolute right-0 top-0 h-40 w-40 bg-radial-gradient from-brand-100/40 to-transparent pointer-events-none" />
                    <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
                        <div className="space-y-3 flex-1">
                            <div className="flex items-center gap-3">
                                <Tag tone={featuredDaysLeft <= 1 ? "rose" : "copper"} dot={true} solid>
                                    {featuredPoll.hasVotedInit ? "Consulta destacada" : "Pendiente de tu voto"}
                                </Tag>
                                <span className="font-mono text-sm tracking-wider cc-text-secondary">
                                    {featuredDaysLeft === 0 ? "Cierra hoy" : `${featuredDaysLeft} día${featuredDaysLeft === 1 ? "" : "s"} para cerrar`}
                                </span>
                            </div>
                            <h2 className="text-2xl font-semibold leading-tight cc-text-primary">
                                <em className="text-italic-serif text-brand-600">{featuredPoll.title}</em>
                            </h2>
                            <p className="text-sm cc-text-secondary max-w-2xl leading-relaxed">
                                {featuredPoll.description || "Revisa las opciones y emite tu voto antes del cierre."}
                            </p>
                            <p className="text-xs font-bold uppercase tracking-wider cc-text-tertiary">
                                {featuredPoll.totalVotes} voto{featuredPoll.totalVotes === 1 ? "" : "s"} registrado{featuredPoll.totalVotes === 1 ? "" : "s"} hasta ahora
                            </p>
                        </div>

                        <div className="shrink-0 lg:max-w-xs w-full lg:w-auto">
                            <a
                                href="#consultas-activas"
                                className="flex w-full items-center justify-center rounded-lg border border-subtle bg-canvas px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider cc-text-primary transition-all hover:border-brand-300 hover:bg-elevated"
                            >
                                {featuredPoll.hasVotedInit ? "Ver resultados" : "Ir a votar"}
                            </a>
                        </div>
                    </div>
                </div>
            )}

            <section className="grid gap-4 md:grid-cols-3">
                <MetricCard icon={<Vote className="h-5 w-5" />} label="Consultas activas" value={activePolls.length} helper="Disponibles para votar" />
                <MetricCard icon={<Users className="h-5 w-5" />} label="Votos activos" value={stats.totalActiveVotes} helper="Participación registrada" />
                <MetricCard icon={<CalendarDays className="h-5 w-5" />} label="Cierran pronto" value={stats.closingSoon} helper="En los próximos 3 días" />
            </section>

            <section id="consultas-activas" className="scroll-mt-24 space-y-5">
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <h2 className="text-xl font-bold cc-text-primary">Consultas activas</h2>
                        <p className="mt-1 text-sm cc-text-secondary">Selecciona una opción y confirma tu voto.</p>
                    </div>
                </div>

                <div className="grid gap-5 lg:grid-cols-2">
                    {activePolls.map((poll) => (
                        <PollCard
                            key={poll.id}
                            now={now}
                            poll={poll}
                            onVote={(optionId) => handleVote(poll.id, optionId)}
                            initialHasVoted={poll.hasVotedInit}
                            initialSelectedOption={poll.votedOptionId}
                        />
                    ))}
                    {activePolls.length === 0 && (
                        <div className="lg:col-span-2">
                            <EmptyState
                                icon={<Vote className="h-6 w-6" />}
                                title="Sin consultas activas"
                                description="No hay votaciones o consultas comunitarias activas en este momento."
                            />
                        </div>
                    )}
                </div>
            </section>

            {closedPolls.length > 0 && (
                <section className="space-y-5">
                    <div>
                        <h2 className="flex items-center gap-2 text-xl font-bold cc-text-primary">
                            <BarChart3 className="h-5 w-5 cc-text-secondary" />
                            Resultados históricos
                        </h2>
                        <p className="mt-1 text-sm cc-text-secondary">Consultas cerradas y participación agregada.</p>
                    </div>
                    <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                        {closedPolls.map((poll) => (
                            <PollCard
                                key={poll.id}
                                now={now}
                                poll={poll}
                                initialHasVoted={poll.hasVotedInit}
                                initialSelectedOption={poll.votedOptionId}
                            />
                        ))}
                    </div>
                </section>
            )}
        </div>
    );
}

function MetricCard({ icon, label, value, helper }: { icon: React.ReactNode; label: string; value: number; helper: string }) {
    return (
        <article className="rounded-xl border border-subtle bg-surface p-5 shadow-sm">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                {icon}
            </div>
            <p className="mt-5 text-3xl font-semibold cc-text-primary">{value}</p>
            <p className="mt-1 text-xs font-bold uppercase tracking-[0.12em] cc-text-secondary">{label}</p>
            <p className="mt-2 text-sm cc-text-secondary">{helper}</p>
        </article>
    );
}
