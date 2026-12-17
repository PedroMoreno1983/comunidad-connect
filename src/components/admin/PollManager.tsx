"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    AlertCircle,
    BarChart3,
    Bell,
    CalendarDays,
    CheckCircle2,
    Clock,
    ExternalLink,
    FileText,
    MessageCircle,
    Plus,
    Send,
    Smartphone,
    Trash2,
    Vote,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { watchPolls } from "@/lib/watchPolls";
import { pollTiming, pollDay, formatPollDate } from "@/lib/pollTiming";
import { Poll } from "@/lib/types";
import { PollsService } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/lib/authContext";

type PollFormState = {
    title: string;
    description: string;
    category: Poll["category"];
    endDate: string;
    options: string[];
    sendChat: boolean;
    sendNotifications: boolean;
    sendWhatsapp: boolean;
};

type DeliverySummary = {
    title: string;
    publishedAt: string;
    chatSent: boolean;
    notificationsSent: number;
    whatsappSent: number;
    whatsappSkipped: number;
    whatsappFailed: number;
    whatsappConfigured: boolean;
};

type PollRecordOption = {
    id?: string;
    text?: string | null;
    label?: string | null;
    votes?: number | string | null;
};

type PollRecord = {
    id: string;
    title: string;
    description?: string | null;
    options?: PollRecordOption[] | null;
    poll_options?: PollRecordOption[] | null;
    endDate?: string | null;
    end_date?: string | null;
    totalVotes?: number | string | null;
    status?: Poll["status"] | null;
    category?: Poll["category"] | null;
    createdAt?: string | null;
    created_at?: string | null;
};


const categoryLabels: Record<Poll["category"], string> = {
    community: "Comunidad",
    maintenance: "Mantención",
    rules: "Reglamento",
    other: "Otro",
};


function getDefaultEndDate() {
    return pollDay(new Date(), 7);
}

function defaultForm(): PollFormState {
    return {
        title: "",
        description: "",
        category: "community",
        endDate: getDefaultEndDate(),
        options: ["A favor", "En contra"],
        sendChat: true,
        sendNotifications: true,
        sendWhatsapp: true,
    };
}

function mapPollRecord(record: PollRecord): Poll {
    const rawOptions = record.options || record.poll_options || [];
    const options = rawOptions.map((option, index: number) => ({
        id: option.id || `${record.id}-option-${index}`,
        text: option.text || option.label || `Opcion ${index + 1}`,
        votes: Number(option.votes || 0),
    }));
    return {
        id: record.id,
        title: record.title,
        description: record.description || "",
        options,
        endDate: record.endDate || record.end_date || new Date().toISOString(),
        totalVotes: Number(record.totalVotes ?? 0),
        status: record.status || "active",
        category: record.category || "community",
        createdAt: record.createdAt || record.created_at || new Date().toISOString(),
    };
}


export function PollManager() {
    const { user } = useAuth();
    const { toast } = useToast();
    const [polls, setPolls] = useState<Poll[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isPublishing, setIsPublishing] = useState(false);
    const [form, setForm] = useState<PollFormState>(() => defaultForm());
    const [deliverySummary, setDeliverySummary] = useState<DeliverySummary | null>(null);
    const deliverySummaryRef = useRef<HTMLDivElement | null>(null);


    const [now, setNow] = useState(() => Date.now());
    const revision = useRef(0);
    useEffect(() => {
        let disposed = false;
        const loadPolls = async () => {
            const requested = revision.current;
            try {
                const data = await PollsService.getAllWithOptions();
                if (!disposed && requested === revision.current) {
                    setPolls((data as PollRecord[]).map(mapPollRecord));
                    setNow(Date.now());
                }
            } catch (err) {
                console.error("Error loading polls:", err);
            } finally {
                if (!disposed) setIsLoading(false);
            }
        };
        const stop = watchPolls(loadPolls);
        return () => {
            disposed = true;
            stop();
        };
    }, []);

    const rows = useMemo(() => polls.map(poll => ({ poll, timing: pollTiming(poll, now) })), [polls, now]);
    const nextChange = rows.reduce((next, row) => Math.min(next, row.timing.nextChange), Infinity);

    useEffect(() => {
        if (!Number.isFinite(nextChange)) return;
        const refresh = () => setNow(Date.now());
        const timer = window.setTimeout(refresh, Math.max(0, nextChange - Date.now()));
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [nextChange]);

    const stats = useMemo(() => {
        const active = rows.filter(row => row.timing.active).length;
        const closingSoon = rows.filter(row => row.timing.closingSoon).length;
        const totalVotes = rows.reduce((sum, row) => sum + row.poll.totalVotes, 0);
        return { active, closingSoon, totalVotes };
    }, [rows]);

    const updateOption = (index: number, value: string) => {
        setForm(prev => ({
            ...prev,
            options: prev.options.map((option, currentIndex) => currentIndex === index ? value : option),
        }));
    };

    const removeOption = (index: number) => {
        setForm(prev => ({
            ...prev,
            options: prev.options.filter((_, currentIndex) => currentIndex !== index),
        }));
    };

    const addOption = () => {
        setForm(prev => ({ ...prev, options: [...prev.options, ""] }));
    };

    const resetForm = () => {
        setForm(defaultForm());
    };

    const showDeliverySummary = (summary: DeliverySummary) => {
        setDeliverySummary(summary);
        window.setTimeout(() => {
            deliverySummaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 80);
    };

    const validateForm = () => {
        const cleanOptions = form.options.map(option => option.trim()).filter(Boolean);
        if (!form.title.trim() || !form.description.trim() || !form.endDate) {
            return "Completa titulo, descripcion y fecha de cierre.";
        }
        if (cleanOptions.length < 2) {
            return "Agrega al menos dos opciones de voto.";
        }
        return null;
    };

    const handleCreatePoll = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!user) return;

        const validationError = validateForm();
        if (validationError) {
            toast({ title: "Faltan datos", description: validationError, variant: "destructive" });
            return;
        }

        const options = form.options.map(option => option.trim()).filter(Boolean);
        setIsPublishing(true);
        setDeliverySummary(null);

        try {

            const response = await fetch("/api/polls", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: form.title,
                    description: form.description,
                    category: form.category,
                    end_date: form.endDate,
                    options,
                    channels: {
                        chat: form.sendChat,
                        notifications: form.sendNotifications,
                        whatsapp: form.sendWhatsapp,
                    },
                }),
            });

            const result = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(result.error || "No se pudo publicar la votacion");
            }

            const createdPoll = mapPollRecord({ ...result.poll, options: result.options });
            revision.current++;
            setPolls(current => [createdPoll, ...current.filter(poll => poll.id !== createdPoll.id)]);
            showDeliverySummary({
                title: createdPoll.title,
                publishedAt: new Date().toISOString(),
                chatSent: Boolean(result.delivery?.chat?.sent),
                notificationsSent: Number(result.delivery?.notifications?.sent || 0),
                whatsappSent: Number(result.delivery?.whatsapp?.sent || 0),
                whatsappSkipped: Number(result.delivery?.whatsapp?.skipped || 0),
                whatsappFailed: Number(result.delivery?.whatsapp?.failed || 0),
                whatsappConfigured: Boolean(result.delivery?.whatsapp?.configured),
            });
            resetForm();
            toast({ title: "Votacion publicada", description: "La consulta quedo disponible y se ejecuto la distribucion.", variant: "success" });
        } catch (error) {
            console.error("Error creating poll:", error);
            toast({
                title: "No se pudo publicar",
                description: error instanceof Error ? error.message : "Hubo un problema al crear la consulta.",
                variant: "destructive",
            });
        } finally {
            setIsPublishing(false);
        }
    };

    return (
        <div className="space-y-8">
            <section className="grid gap-4 md:grid-cols-3">
                <StatCard icon={<Vote className="h-5 w-5" />} label="Consultas activas" value={stats.active} helper="Disponibles para votar" />
                <StatCard icon={<Clock className="h-5 w-5" />} label="Cierran pronto" value={stats.closingSoon} helper="En los próximos 3 días" />
                <StatCard icon={<BarChart3 className="h-5 w-5" />} label="Votos registrados" value={stats.totalVotes} helper="Histórico del módulo" dark />
            </section>

            <section className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.35fr)]">
                <form id="crear-votacion" onSubmit={handleCreatePoll} className="min-w-0 rounded-2xl border" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                    <div className="border-b p-5" style={{ borderColor: "var(--cc-line)" }}>
                        <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}>
                                <Plus className="h-5 w-5" />
                            </div>
                            <div>
                                <h2 className="font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)", fontSize: 19 }}>Nueva votacion</h2>
                                <p className="text-sm cc-text-secondary">Crea la consulta y decide por que canales enviarla.</p>
                            </div>
                        </div>
                    </div>

                    <div className="space-y-5 p-5">
                        <Field label="Titulo">
                            <Input
                                value={form.title}
                                onChange={event => setForm({ ...form, title: event.target.value })}
                                placeholder="Ej: Aprobacion presupuesto ascensor Torre B"
                                className="rounded-lg"
                            />
                        </Field>

                        <Field label="Descripcion para residentes">
                            <textarea
                                value={form.description}
                                onChange={event => setForm({ ...form, description: event.target.value })}
                                placeholder="Explica que se vota, por que importa y que pasa si se aprueba."
                                className="min-h-28 w-full resize-none rounded-lg border px-4 py-3 text-sm outline-none transition-colors focus:border-[var(--cc-copper)] focus:ring-2 focus:ring-[var(--cc-copper)]/15"
                                style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}
                            />
                        </Field>

                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Categoria">
                                <select
                                    value={form.category}
                                    onChange={event => setForm({ ...form, category: event.target.value as Poll["category"] })}
                                    className="h-11 w-full rounded-lg border px-3 text-sm font-medium cc-text-primary outline-none focus:border-[var(--cc-copper)] focus:ring-2 focus:ring-[var(--cc-copper)]/15"
                                    style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}
                                >
                                    <option value="community">Comunidad</option>
                                    <option value="maintenance">Mantención</option>
                                    <option value="rules">Reglamento</option>
                                    <option value="other">Otro</option>
                                </select>
                            </Field>
                            <Field label="Fecha de cierre">
                                <Input
                                    type="date"
                                    min={pollDay()}
                                    value={form.endDate}
                                    onChange={event => setForm({ ...form, endDate: event.target.value })}
                                    className="rounded-lg"
                                />
                                <span className="text-xs cc-text-secondary">Hasta las 23:59, hora de Santiago.</span>
                            </Field>
                        </div>

                        <div className="space-y-3">
                            <div className="flex items-center justify-between gap-3">
                                <p className="text-xs font-bold uppercase tracking-[0.12em] cc-text-secondary">Opciones de voto</p>
                                <button type="button" onClick={addOption} className="text-xs font-semibold" style={{ color: "var(--cc-copper)" }}>
                                    Agregar opcion
                                </button>
                            </div>
                            {form.options.map((option, index) => (
                                <div key={index} className="flex min-w-0 gap-2">
                                    <Input
                                        value={option}
                                        onChange={event => updateOption(index, event.target.value)}
                                        placeholder={`Opcion ${index + 1}`}
                                        className="min-w-0 rounded-lg"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => removeOption(index)}
                                        disabled={form.options.length <= 2}
                                        className="inline-flex h-11 w-11 items-center justify-center rounded-full border text-[var(--cc-ink-faint)] transition-colors hover:bg-[var(--cc-rose-tint)] hover:text-[var(--cc-rose)] disabled:cursor-not-allowed disabled:opacity-40"
                                        style={{ borderColor: "var(--cc-line)" }}
                                        title="Eliminar opcion"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </button>
                                </div>
                            ))}
                        </div>

                        <div className="rounded-xl border p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                            <p className="mb-3 text-xs font-bold uppercase tracking-[0.12em] cc-text-secondary">Canales de envio</p>
                            <ChannelToggle
                                checked={form.sendChat}
                                onChange={checked => setForm({ ...form, sendChat: checked })}
                                icon={<MessageCircle className="h-4 w-4" />}
                                label="Chat general de la aplicacion"
                                helper="Publica un mensaje visible para la comunidad."
                            />
                            <ChannelToggle
                                checked={form.sendNotifications}
                                onChange={checked => setForm({ ...form, sendNotifications: checked })}
                                icon={<Bell className="h-4 w-4" />}
                                label="Notificacion in-app"
                                helper="Crea una alerta para cada residente."
                            />
                            <ChannelToggle
                                checked={form.sendWhatsapp}
                                onChange={checked => setForm({ ...form, sendWhatsapp: checked })}
                                icon={<Smartphone className="h-4 w-4" />}
                                label="WhatsApp"
                                helper="Envia a residentes con telefono y WhatsApp habilitado."
                            />
                        </div>

                        <div className="rounded-xl border border-warning-border bg-warning-bg p-4">
                            <div className="flex gap-3">
                                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-warning-fg" />
                                <p className="text-sm leading-6 text-warning-fg">
                                    Revisa el texto antes de enviar. Si activas WhatsApp, se mandara solo a residentes que hayan habilitado ese canal y tengan telefono valido.
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className="flex flex-col gap-3 border-t p-5 sm:flex-row" style={{ borderColor: "var(--cc-line)" }}>
                        <Button type="button" variant="outline" className="sm:flex-1" onClick={resetForm} disabled={isPublishing}>
                            Limpiar
                        </Button>
                        <Button type="submit" className="sm:flex-[2]" disabled={isPublishing}>
                            <Send className="h-4 w-4" />
                            {isPublishing ? "Publicando..." : "Publicar y enviar"}
                        </Button>
                    </div>
                </form>

                <div className="min-w-0 space-y-5">
                    <section className="rounded-2xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                        <div className="flex items-start gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}>
                                <FileText className="h-5 w-5" />
                            </div>
                            <div className="min-w-0">
                                <h2 className="font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)", fontSize: 19 }}>Flujo de publicacion</h2>
                                <p className="mt-1 text-sm leading-6 cc-text-secondary">
                                    Cada consulta termina en el centro de votacion del residente, un anuncio para la comunidad y un registro de envio para auditoria.
                                </p>
                            </div>
                        </div>
                        <div className="mt-5 grid gap-3 sm:grid-cols-3">
                            <FlowStep label="1. Crear" text="Define pregunta, cierre y opciones." />
                            <FlowStep label="2. Distribuir" text="Chat, notificacion app y WhatsApp." />
                            <FlowStep label="3. Medir" text="Revisa participacion y cierre." />
                        </div>
                    </section>

                    {deliverySummary && (
                        <div ref={deliverySummaryRef}>
                            <DeliverySummaryCard summary={deliverySummary} />
                        </div>
                    )}

                    <section id="votaciones-publicadas" className="overflow-hidden rounded-2xl border" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                        <div className="flex flex-col gap-3 border-b p-5 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: "var(--cc-line)" }}>
                            <div>
                                <h2 className="font-semibold cc-text-primary" style={{ fontFamily: "var(--cc-font-display)", fontSize: 19 }}>Votaciones publicadas</h2>
                                <p className="text-sm cc-text-secondary">Seguimiento de consultas, participacion y fecha de cierre.</p>
                            </div>
                            <div className="inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold cc-text-secondary" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                                <CalendarDays className="h-4 w-4" />
                                Ordenadas por publicacion
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[760px] text-sm">
                                <thead className="border-b text-xs font-bold uppercase tracking-[0.08em] cc-text-secondary" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                                    <tr>
                                        <th className="px-5 py-4 text-left">Votacion</th>
                                        <th className="px-5 py-4 text-left">Opciones</th>
                                        <th className="px-5 py-4 text-left">Participacion</th>
                                        <th className="px-5 py-4 text-left">Estado</th>
                                        <th className="px-5 py-4 text-left">Cierre</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--cc-line)]">
                                    {isLoading ? (
                                        <tr>
                                            <td colSpan={5} className="px-5 py-12 text-center cc-text-secondary">Cargando consultas...</td>
                                        </tr>
                                    ) : polls.length === 0 ? (
                                        <tr>
                                            <td colSpan={5} className="px-5 py-12 text-center cc-text-secondary">Aún no hay votaciones publicadas.</td>
                                        </tr>
                                    ) : rows.map(({ poll, timing }) => {
                                        return (
                                            <tr key={poll.id} className="hover:bg-[var(--cc-paper-warm)]">
                                                <td className="px-5 py-5">
                                                    <div className="flex items-start gap-3">
                                                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}>
                                                            <Vote className="h-5 w-5" />
                                                        </div>
                                                        <div>
                                                            <p className="font-semibold cc-text-primary">{poll.title}</p>
                                                            <p className="mt-1 line-clamp-2 max-w-md text-xs cc-text-secondary">{poll.description}</p>
                                                            <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--cc-copper)" }}>{categoryLabels[poll.category]}</p>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-5 py-5">
                                                    <div className="flex flex-wrap gap-2">
                                                        {poll.options.slice(0, 3).map(option => (
                                                            <span key={option.id} className="rounded-full border px-2.5 py-1 text-xs font-semibold cc-text-secondary" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                                                                {option.text}
                                                            </span>
                                                        ))}
                                                        {poll.options.length > 3 && (
                                                            <span className="rounded-full px-2.5 py-1 text-xs font-semibold cc-text-secondary" style={{ background: "var(--cc-paper-warm)" }}>+{poll.options.length - 3}</span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-5 py-5">
                                                    <p className="font-semibold cc-text-primary">{poll.totalVotes} {poll.totalVotes === 1 ? "voto" : "votos"}</p>
                                                </td>
                                                <td className="px-5 py-5">
                                                    <span className="rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-[0.08em]" style={timing.active ? { background: "var(--cc-success-bg)", color: "var(--cc-success-fg)" } : { background: "var(--cc-paper-warm)", color: "var(--cc-ink-muted)" }}>
                                                        {timing.active ? "Activa" : "Cerrada"}
                                                    </span>
                                                </td>
                                                <td className="px-5 py-5 font-semibold cc-text-secondary">{timing.label}{timing.active && <span className="block text-xs">{formatPollDate(poll.endDate)}</span>}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </div>
            </section>
        </div>
    );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className="block min-w-0 space-y-2">
            <span className="text-xs font-bold uppercase tracking-[0.12em] cc-text-secondary">{label}</span>
            {children}
        </label>
    );
}

function StatCard({ icon, label, value, helper, dark = false }: { icon: React.ReactNode; label: string; value: number; helper: string; dark?: boolean }) {
    return (
        <article className="rounded-2xl border p-5" style={dark
            ? { borderColor: "var(--cc-line)", background: "var(--cc-ink)", color: "var(--cc-paper)" }
            : { borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
            <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-full" style={dark
                    ? { background: "rgba(255,255,255,0.1)", color: "var(--cc-copper-tint)" }
                    : { background: "var(--cc-copper-tint)", color: "var(--cc-copper)" }}>
                    {icon}
                </div>
                {dark && <CheckCircle2 className="h-5 w-5" style={{ color: "var(--cc-sage)" }} />}
            </div>
            <p className="mt-5 text-3xl font-semibold" style={{ fontFamily: "var(--cc-font-display)", color: dark ? "#fff" : "var(--cc-ink)" }}>{value}</p>
            <p className="mt-1 text-xs font-bold uppercase tracking-[0.12em]" style={{ color: dark ? "var(--cc-ink-tertiary)" : "var(--cc-ink-muted)" }}>{label}</p>
            <p className="mt-2 text-sm" style={{ color: dark ? "var(--cc-ink-muted)" : "var(--cc-ink-muted)" }}>{helper}</p>
        </article>
    );
}

function FlowStep({ label, text }: { label: string; text: string }) {
    return (
        <div className="rounded-lg border p-3" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
            <p className="text-xs font-bold uppercase tracking-[0.12em]" style={{ color: "var(--cc-copper)" }}>{label}</p>
            <p className="mt-1 text-sm leading-5 cc-text-secondary">{text}</p>
        </div>
    );
}

function ChannelToggle({
    checked,
    onChange,
    icon,
    label,
    helper,
}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    icon: React.ReactNode;
    label: string;
    helper: string;
}) {
    return (
        <label className="flex cursor-pointer items-start gap-3 border-t py-3 first:border-t-0 first:pt-0 last:pb-0" style={{ borderColor: "var(--cc-line)" }}>
            <input
                type="checkbox"
                checked={checked}
                onChange={event => onChange(event.target.checked)}
                className="mt-1 h-4 w-4 rounded accent-[var(--cc-copper)]"
                style={{ borderColor: "var(--cc-line)" }}
            />
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full cc-text-secondary" style={{ background: "var(--cc-paper)" }}>{icon}</span>
            <span>
                <span className="block text-sm font-semibold cc-text-primary">{label}</span>
                <span className="mt-0.5 block text-xs leading-5 cc-text-secondary">{helper}</span>
            </span>
        </label>
    );
}

function DeliverySummaryCard({ summary }: { summary: DeliverySummary }) {
    return (
        <section className="rounded-2xl border border-success-border bg-success-bg p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white" style={{ background: "var(--cc-sage)" }}>
                        <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div>
                        <h3 className="font-semibold text-success-fg">
                            Votacion enviada
                        </h3>
                        <p className="mt-1 text-sm leading-6 text-success-fg">{summary.title}</p>
                        <p className="mt-1 text-xs font-semibold text-success-fg opacity-70">
                            Publicada {new Date(summary.publishedAt).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" })}
                        </p>
                    </div>
                </div>
                <a
                    href="/votaciones"
                    className="inline-flex items-center justify-center gap-2 rounded-full border px-3 py-2 text-sm font-semibold text-success-fg transition-colors hover:opacity-80"
                    style={{ borderColor: "var(--cc-success-border)", background: "var(--cc-paper)" }}
                >
                    Ver centro residente
                    <ExternalLink className="h-4 w-4" />
                </a>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl p-3" style={{ background: "var(--cc-paper)" }}>
                    <p className="text-xs font-bold uppercase tracking-[0.1em] cc-text-secondary">Chat app</p>
                    <p className="mt-1 text-sm font-semibold cc-text-primary">{summary.chatSent ? "Publicado" : "No enviado"}</p>
                </div>
                <div className="rounded-xl p-3" style={{ background: "var(--cc-paper)" }}>
                    <p className="text-xs font-bold uppercase tracking-[0.1em] cc-text-secondary">Notificaciones</p>
                    <p className="mt-1 text-sm font-semibold cc-text-primary">{summary.notificationsSent}</p>
                </div>
                <div className="rounded-xl p-3" style={{ background: "var(--cc-paper)" }}>
                    <p className="text-xs font-bold uppercase tracking-[0.1em] cc-text-secondary">WhatsApp</p>
                    <p className="mt-1 text-sm font-semibold cc-text-primary">
                        {summary.whatsappConfigured ? `${summary.whatsappSent} enviados` : "Sin configurar"}
                    </p>
                    {(summary.whatsappSkipped > 0 || summary.whatsappFailed > 0) && (
                        <p className="mt-1 text-xs cc-text-secondary">{summary.whatsappSkipped} omitidos, {summary.whatsappFailed} fallidos</p>
                    )}
                </div>
            </div>
        </section>
    );
}
