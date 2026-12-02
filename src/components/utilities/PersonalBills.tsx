"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    BellOff, BellRing, Camera, Check, Copy, Droplets, ExternalLink, Flame, FileUp, History, Loader2, Lock, Pencil, Plus, Route, Smartphone, Trash2, Wifi, Zap,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { SkeletonCard } from "@/components/ui/Skeleton";
import { Eyebrow, DisplayHeading } from "@/components/cc/Eyebrow";
import { useToast } from "@/components/ui/Toast";
import { PersonalBillInbox } from "@/components/utilities/PersonalBillInbox";
import { UtilityAccountsService } from "@/lib/api";
import { todayInChile, formatFinanceDate } from "@/lib/finance/chileDates";
import { formatBillPeriod } from "@/lib/utilities/personalBill";
import { prepareBillUpload } from "@/lib/utilities/prepareBillPhoto";
import { handleExternalLinkClick } from "@/lib/native/externalBrowser";
import { compareBillCycles, currentBillCycle, type BillCycle } from "@/lib/utilities/billCycle";
import {
    UTILITY_PROVIDERS, UTILITY_SERVICES, UTILITY_SERVICE_LABELS, findUtilityProvider, normalizeCustomerNumber,
} from "@/lib/utilities/providers";
import type { PersonalBillExtract, PersonalBillService, ResidentUtilityAccount } from "@/lib/types";

const SERVICE_ICONS: Record<PersonalBillService, typeof Zap> = {
    electricity: Zap, water: Droplets, gas: Flame, internet: Wifi, highway: Route, mobile: Smartphone,
};
const field = "w-full rounded-lg border px-3 py-2 text-sm";
const fieldStyle = { borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" };
const money = (value: number) => `$${value.toLocaleString("es-CL")}`;

function statusText(cycle: BillCycle): string {
    if (cycle.paid) return cycle.dueDate ? `Pagada · vencía el ${formatFinanceDate(cycle.dueDate)}` : "Pagada este mes";
    if (!cycle.dueDate || cycle.days === null) return "Sin fecha de vencimiento";
    if (cycle.days === 0) return "Vence hoy";
    if (cycle.days < 0) return `Venció el ${formatFinanceDate(cycle.dueDate)}`;
    return `Vence el ${formatFinanceDate(cycle.dueDate)} · en ${cycle.days} ${cycle.days === 1 ? "día" : "días"}`;
}

function statusColor(cycle: BillCycle): string {
    if (cycle.state === "paid") return "var(--cc-success-fg)";
    if (cycle.state === "overdue") return "var(--cc-danger-fg)";
    if (cycle.state === "today" || cycle.state === "soon") return "var(--cc-warning-fg)";
    return "var(--cc-text-secondary)";
}

/** Formulario: lo que la persona está escribiendo, para agregar o editar. */
interface Draft {
    service: PersonalBillService;
    provider: string;
    customerNumber: string;
    alias: string;
    dueDay: string;
    billDueDate: string;
    billAmount: string;
    billPeriod: string;
}

const EMPTY_DRAFT: Draft = { service: "electricity", provider: "enel", customerNumber: "", alias: "", dueDay: "", billDueDate: "", billAmount: "", billPeriod: "" };

function draftOf(account: ResidentUtilityAccount): Draft {
    return {
        service: account.service, provider: account.provider, customerNumber: account.customerNumber, alias: account.alias,
        dueDay: account.dueDay?.toString() ?? "", billDueDate: account.billDueDate ?? "", billAmount: account.billAmount?.toString() ?? "", billPeriod: account.billPeriod ?? "",
    };
}

export function PersonalBills({ reminderChannel }: { reminderChannel: "app" | "email" }) {
    const { toast } = useToast();
    const [accounts, setAccounts] = useState<ResidentUtilityAccount[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [saving, setSaving] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [editing, setEditing] = useState<ResidentUtilityAccount | null>(null);
    const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
    const [readingBill, setReadingBill] = useState(false);
    const [billMessage, setBillMessage] = useState("");
    const [mismatch, setMismatch] = useState<PersonalBillExtract | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [historyId, setHistoryId] = useState<string | null>(null);
    const [paymentOutId, setPaymentOutId] = useState<string | null>(null);
    const [returnPromptId, setReturnPromptId] = useState<string | null>(null);
    const formRef = useRef<HTMLFormElement>(null);
    const today = todayInChile();

    const load = useCallback(async () => {
        try {
            setAccounts(await UtilityAccountsService.list());
        } catch (error) {
            toast({ title: "No pudimos cargar tus cuentas", description: error instanceof Error ? error.message : "", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    }, [toast]);

    useEffect(() => { void load(); }, [load]);

    useEffect(() => {
        if (showForm) formRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, [showForm, editing]);

    // Al volver del portal de pago, preguntar si se pagó: así no queda sin marcar.
    useEffect(() => {
        if (!paymentOutId) return;
        const onVisible = () => {
            if (document.visibilityState !== "visible") return;
            setReturnPromptId(paymentOutId);
            setPaymentOutId(null);
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => document.removeEventListener("visibilitychange", onVisible);
    }, [paymentOutId]);

    const rows = useMemo(() => accounts
        .map(account => ({ account, cycle: currentBillCycle(account, today) }))
        .sort((a, b) => compareBillCycles(a.cycle, b.cycle)), [accounts, today]);

    const summary = useMemo(() => {
        const pending = rows.filter(row => !row.cycle.paid && row.cycle.dueDate);
        const known = pending.filter(row => row.cycle.amount !== null);
        return {
            pending: pending.length,
            total: known.reduce((sum, row) => sum + (row.cycle.amount ?? 0), 0),
            withoutAmount: pending.length - known.length,
            overdue: pending.filter(row => row.cycle.state === "overdue").length,
            next: pending.find(row => row.cycle.state !== "overdue"),
            paid: rows.filter(row => row.cycle.paid).length,
        };
    }, [rows]);

    const providersForService = useMemo(() => UTILITY_PROVIDERS.filter(item => item.service === draft.service)
        .sort((a, b) => a.name.localeCompare(b.name, "es-CL")), [draft.service]);
    const selectedProvider = findUtilityProvider(draft.provider);
    const dueDayError = draft.dueDay !== "" && !(Number.isInteger(Number(draft.dueDay)) && Number(draft.dueDay) >= 1 && Number(draft.dueDay) <= 31)
        ? "Escribe un día del 1 al 31." : "";

    const patch = (changes: Partial<Draft>) => setDraft(current => ({ ...current, ...changes }));

    function chooseService(next: PersonalBillService) {
        const first = UTILITY_PROVIDERS.filter(item => item.service === next).sort((a, b) => a.name.localeCompare(b.name, "es-CL"))[0];
        patch({ service: next, provider: first?.id ?? "", customerNumber: "" });
    }

    function chooseProvider(next: string) {
        if (next === draft.provider) return;
        patch({ provider: next, customerNumber: "" });
    }

    function openForm(account: ResidentUtilityAccount | null = null) {
        setEditing(account);
        setDraft(account ? draftOf(account) : EMPTY_DRAFT);
        setBillMessage("");
        setMismatch(null);
        setShowForm(true);
    }

    function closeForm() {
        setShowForm(false);
        setEditing(null);
        setMismatch(null);
    }

    /** Aplica lo leído de la boleta. keepNumber: la persona prefirió conservar su número. */
    function applyBill(bill: PersonalBillExtract, keepNumber = false) {
        setDraft(current => {
            const detected = bill.provider ? findUtilityProvider(bill.provider) : undefined;
            // La empresa detectada solo cambia el formulario al agregar: al editar manda la cuenta.
            const provider = !editing && detected ? detected : findUtilityProvider(current.provider);
            const changedProvider = provider?.id !== current.provider;
            const acceptsNumber = /^(n°|código)/i.test(provider?.customerNumberLabel ?? "") || Boolean(provider?.customerNumberLabel.includes("código de cliente"));
            const customerNumber = keepNumber ? current.customerNumber
                : acceptsNumber && bill.customerNumber ? bill.customerNumber
                    : changedProvider ? "" : current.customerNumber;
            return {
                ...current,
                service: provider?.service ?? current.service,
                provider: provider?.id ?? current.provider,
                customerNumber,
                billDueDate: bill.dueDate ?? current.billDueDate,
                billAmount: bill.amount != null ? String(bill.amount) : current.billAmount,
                billPeriod: bill.servicePeriod ?? current.billPeriod,
                dueDay: current.dueDay || (bill.dueDate ? String(Number(bill.dueDate.slice(8, 10))) : ""),
            };
        });
        setMismatch(null);
        const missing = [!bill.dueDate && "vencimiento", bill.amount == null && "monto", !bill.customerNumber && "número"].filter(Boolean);
        const how = bill.source === "vision" ? "Leímos la foto o el escaneo." : "Leímos el PDF.";
        const period = formatBillPeriod(bill.servicePeriod);
        const unknownCompany = !bill.provider && bill.company ? ` La empresa leída («${bill.company}») no está en la lista: elígela a mano.` : "";
        const check = missing.length ? `Falta completar: ${missing.join(", ")}.` : "Revisa los datos antes de guardar.";
        setBillMessage(`${how}${period ? ` Boleta de ${period}.` : ""} ${check}${unknownCompany}`);
    }

    async function readBill(file: File) {
        setReadingBill(true);
        setBillMessage("");
        setMismatch(null);
        try {
            const bill = await UtilityAccountsService.readBill(await prepareBillUpload(file));
            const detected = bill.provider ? findUtilityProvider(bill.provider) : undefined;
            if (editing && detected && detected.id !== editing.provider) {
                setBillMessage(`Esta boleta parece de ${detected.name} y esta cuenta es de ${findUtilityProvider(editing.provider)?.name ?? "otra empresa"}. Verifica el archivo.`);
                return;
            }
            const provider = findUtilityProvider(draft.provider);
            const usesNumber = /^(n°|código)/i.test(provider?.customerNumberLabel ?? "");
            const sameProvider = !bill.provider || bill.provider === draft.provider;
            if (usesNumber && sameProvider && bill.customerNumber && draft.customerNumber
                && normalizeCustomerNumber(draft.customerNumber) !== bill.customerNumber) {
                setMismatch(bill);
                return;
            }
            applyBill(bill);
        } catch (error) {
            setBillMessage(error instanceof Error ? error.message : "No pudimos leer la boleta.");
        } finally {
            setReadingBill(false);
        }
    }

    async function save(event: React.FormEvent) {
        event.preventDefault();
        if (dueDayError) return;
        setSaving(true);
        try {
            const values = {
                service: draft.service, provider: draft.provider, customerNumber: draft.customerNumber, alias: draft.alias,
                dueDay: draft.dueDay ? Number(draft.dueDay) : null,
                billDueDate: draft.billDueDate || null, billAmount: draft.billAmount === "" ? null : Number(draft.billAmount),
                billPeriod: draft.billPeriod || null,
            };
            const account = editing
                ? await UtilityAccountsService.update(editing.id, values)
                : await UtilityAccountsService.create({ ...values, remindersEnabled: true });
            setAccounts(current => editing ? current.map(item => item.id === account.id ? account : item) : [...current, account]);
            closeForm();
            const cycle = currentBillCycle(account, today);
            toast({ title: editing ? "Cuenta actualizada" : "Cuenta guardada",
                description: account.remindersEnabled && cycle.dueDate
                    ? `Te avisaremos ${reminderChannel === "email" ? "por correo" : "en la app"} antes del ${formatFinanceDate(cycle.dueDate)}.` : undefined });
        } catch (error) {
            toast({ title: "No se guardó", description: error instanceof Error ? error.message : "", variant: "destructive" });
        } finally {
            setSaving(false);
        }
    }

    async function update(account: ResidentUtilityAccount, changes: Parameters<typeof UtilityAccountsService.update>[1], success?: string) {
        setBusyId(account.id);
        try {
            const updated = await UtilityAccountsService.update(account.id, changes);
            setAccounts(current => current.map(item => item.id === updated.id ? updated : item));
            if (success) toast({ title: success });
        } catch (error) {
            toast({ title: "No se guardó", description: error instanceof Error ? error.message : "", variant: "destructive" });
        } finally {
            setBusyId(null);
        }
    }

    function togglePaid(account: ResidentUtilityAccount, cycle: BillCycle) {
        setReturnPromptId(null);
        const changes = cycle.source === "bill"
            ? { paidBillDueDate: cycle.paid ? null : cycle.dueDate }
            : { paidPeriod: cycle.paid ? null : cycle.period };
        void update(account, changes, cycle.paid ? "Pago desmarcado" : "Marcada como pagada");
    }

    async function remove(account: ResidentUtilityAccount) {
        setBusyId(account.id);
        try {
            await UtilityAccountsService.remove(account.id);
            setAccounts(current => current.filter(item => item.id !== account.id));
            setConfirmDeleteId(null);
            toast({ title: "Cuenta quitada" });
        } catch (error) {
            toast({ title: "No se quitó", description: error instanceof Error ? error.message : "", variant: "destructive" });
        } finally {
            setBusyId(null);
        }
    }

    async function copyIdentifier(account: ResidentUtilityAccount) {
        const target = findUtilityProvider(account.provider);
        const label = (target?.customerNumberLabel ?? "dato de pago").toLowerCase();
        try {
            await navigator.clipboard.writeText(account.customerNumber);
            toast({ title: `Copiamos tu ${label}`, description: target ? `Pégalo en el portal de ${target.name}.` : undefined });
        } catch {
            toast({ title: `Tu ${label}: ${account.customerNumber}`, description: target ? `Escríbelo en el portal de ${target.name}.` : undefined });
        }
    }

    /**
     * En la web el enlace abre una pestaña y la vuelta se detecta con
     * visibilitychange. En la app nativa se abre el navegador integrado y la
     * vuelta llega cuando la persona lo cierra.
     */
    function goPay(event: React.MouseEvent<HTMLAnchorElement>, account: ResidentUtilityAccount, url: string) {
        void copyIdentifier(account);
        setReturnPromptId(null);
        const native = handleExternalLinkClick(event, url, () => setReturnPromptId(account.id));
        setPaymentOutId(native ? null : account.id);
    }

    const reminderNote = reminderChannel === "email"
        ? "Te avisamos por correo 3 días antes y el día del vencimiento."
        : "Te avisamos en la app 3 días antes y el día del vencimiento.";

    return (
        <div className="w-full space-y-8">
            <div className="space-y-2">
                <Eyebrow>Pagos personales</Eyebrow>
                <DisplayHeading size={32}>Cuentas</DisplayHeading>
                <p className="max-w-2xl text-sm font-medium cc-text-secondary">
                    Tus cuentas de agua, luz, gas, internet, autopistas y celular en un solo lugar. Ve cuánto y cuándo vence, y paga en el portal de cada empresa.
                    Puedes subir el PDF, una foto de la boleta o reenviarla desde tu correo.
                </p>
                <p className="flex items-center gap-1.5 text-xs cc-text-tertiary">
                    <Lock className="h-3.5 w-3.5" /> Solo tú ves estas cuentas. La administración no tiene acceso.
                </p>
            </div>

            <PersonalBillInbox onAccountsChanged={() => void load()} />

            {loading ? (
                <div className="space-y-3" aria-busy="true" aria-label="Cargando cuentas">
                    <SkeletonCard /><SkeletonCard />
                </div>
            ) : accounts.length === 0 && !showForm ? (
                <EmptyState
                    icon={<Zap className="h-6 w-6" />}
                    title="Aún no registras cuentas"
                    description="Sube la boleta en PDF o una foto y completamos los datos. Te avisamos antes de cada vencimiento."
                    action={<Button type="button" onClick={() => openForm()} leadingIcon={<Plus className="h-4 w-4" />}>Agregar cuenta</Button>}
                />
            ) : (
                <div className="space-y-3">
                    {accounts.length > 0 && <Summary summary={summary} reminderNote={reminderNote} />}

                    {rows.map(({ account, cycle }) => {
                        const target = findUtilityProvider(account.provider);
                        const Icon = SERVICE_ICONS[account.service];
                        const busy = busyId === account.id;
                        const alert = cycle.state === "overdue" || cycle.state === "today" || cycle.state === "soon";
                        const history = account.paymentHistory ?? [];
                        return (
                            <article key={account.id} className="rounded-2xl border p-4 sm:p-5"
                                style={{ borderColor: alert ? statusColor(cycle) : "var(--cc-line)", background: "var(--cc-paper)" }}>
                                {returnPromptId === account.id && !cycle.paid && (
                                    <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm"
                                        style={{ background: "var(--cc-paper-warm)" }}>
                                        <span className="font-semibold cc-text-primary">¿Pudiste pagar en {target?.name ?? "el portal"}?</span>
                                        <span className="flex gap-2">
                                            <Button type="button" size="sm" disabled={busy} onClick={() => togglePaid(account, cycle)} leadingIcon={<Check className="h-3.5 w-3.5" />}>Sí, ya pagué</Button>
                                            <Button type="button" size="sm" variant="ghost" onClick={() => setReturnPromptId(null)}>Todavía no</Button>
                                        </span>
                                    </div>
                                )}
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                    <div className="flex min-w-0 flex-1 items-start gap-3">
                                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: "var(--cc-bg-elevated)" }}>
                                            <Icon className="h-5 w-5 cc-text-secondary" aria-hidden="true" />
                                        </span>
                                        <div className="min-w-0">
                                            <p className="font-semibold cc-text-primary">
                                                {target?.name ?? account.provider}
                                                <span className="font-normal cc-text-secondary"> · {UTILITY_SERVICE_LABELS[account.service]}{account.alias && ` · ${account.alias}`}</span>
                                            </p>
                                            <button type="button" onClick={() => void copyIdentifier(account)}
                                                className="mt-0.5 inline-flex max-w-full items-center gap-1.5 text-sm cc-text-secondary hover:underline"
                                                aria-label={`Copiar ${target?.customerNumberLabel ?? "dato de pago"}`}>
                                                <span>{target?.customerNumberLabel ?? "N° de cliente"}</span>
                                                <span className="break-all font-mono font-semibold cc-text-primary">{account.customerNumber}</span>
                                                <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                            </button>
                                            <p className="mt-1 text-sm font-medium" style={{ color: statusColor(cycle) }}>{statusText(cycle)}</p>
                                            {cycle.source === "bill" && formatBillPeriod(account.billPeriod) && (
                                                <p className="text-xs cc-text-tertiary">Boleta de {formatBillPeriod(account.billPeriod)}</p>
                                            )}
                                            {cycle.amount === null && cycle.lastAmount !== null && !cycle.paid && (
                                                <p className="text-xs cc-text-tertiary">Última boleta: {money(cycle.lastAmount)}</p>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-col sm:flex-nowrap sm:items-end sm:justify-start">
                                        {cycle.amount !== null && (
                                            <p className="font-serif text-2xl leading-none cc-text-primary" style={{ textDecoration: cycle.paid ? "line-through" : undefined, opacity: cycle.paid ? 0.6 : 1 }}>
                                                {money(cycle.amount)}
                                            </p>
                                        )}
                                        <div className="flex flex-wrap gap-2 sm:justify-end">
                                            {target && !cycle.paid && (
                                                <a href={target.payUrl} target="_blank" rel="noopener noreferrer" onClick={event => goPay(event, account, target.payUrl)}
                                                    className="inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] font-medium text-white"
                                                    style={{ backgroundColor: "var(--cc-brand-500)" }}>
                                                    Pagar en {target.name} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                                </a>
                                            )}
                                            <Button type="button" size="sm" variant={cycle.paid ? "ghost" : "outline"} disabled={busy}
                                                onClick={() => togglePaid(account, cycle)}
                                                leadingIcon={cycle.paid ? undefined : <Check className="h-3.5 w-3.5" />}>
                                                {cycle.paid ? "Deshacer" : "Ya pagué"}
                                            </Button>
                                        </div>
                                    </div>
                                </div>

                                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3 text-xs cc-text-secondary" style={{ borderColor: "var(--cc-line)" }}>
                                    <button type="button" className="flex items-center gap-1 hover:underline" disabled={saving || readingBill} onClick={() => openForm(account)}>
                                        <FileUp className="h-3.5 w-3.5" /> {account.billDueDate || account.billAmount != null ? "Nueva boleta" : "Cargar boleta"}
                                    </button>
                                    <button type="button" className="flex items-center gap-1 hover:underline" disabled={saving || readingBill} onClick={() => openForm(account)}>
                                        <Pencil className="h-3.5 w-3.5" /> Editar
                                    </button>
                                    <button type="button" className="flex items-center gap-1 hover:underline" disabled={busy}
                                        onClick={() => void update(account, { remindersEnabled: !account.remindersEnabled },
                                            account.remindersEnabled ? "Avisos apagados para esta cuenta" : "Avisos activados")}>
                                        {account.remindersEnabled ? <BellRing className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                                        {account.remindersEnabled ? "Avisos activados" : "Avisos apagados"}
                                    </button>
                                    {history.length > 0 && (
                                        <button type="button" className="flex items-center gap-1 hover:underline" aria-expanded={historyId === account.id}
                                            onClick={() => setHistoryId(current => current === account.id ? null : account.id)}>
                                            <History className="h-3.5 w-3.5" /> Pagos ({history.length})
                                        </button>
                                    )}
                                    {target?.billUrl && (
                                        <a href={target.billUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 hover:underline"
                                            onClick={event => target.billUrl && handleExternalLinkClick(event, target.billUrl)}>
                                            <ExternalLink className="h-3.5 w-3.5" /> Copia de boleta
                                        </a>
                                    )}
                                    {confirmDeleteId === account.id ? (
                                        <span className="ml-auto flex items-center gap-2">
                                            <span className="cc-text-primary">¿Quitar esta cuenta?</span>
                                            <button type="button" className="font-semibold hover:underline" style={{ color: "var(--cc-danger-fg)" }} disabled={busy} onClick={() => void remove(account)}>Sí, quitar</button>
                                            <button type="button" className="hover:underline" onClick={() => setConfirmDeleteId(null)}>No</button>
                                        </span>
                                    ) : (
                                        <button type="button" className="ml-auto flex items-center gap-1 hover:underline" style={{ color: "var(--cc-danger-fg)" }} disabled={busy}
                                            onClick={() => setConfirmDeleteId(account.id)}>
                                            <Trash2 className="h-3.5 w-3.5" /> Quitar
                                        </button>
                                    )}
                                </div>

                                {historyId === account.id && history.length > 0 && (
                                    <ul className="mt-3 space-y-1 text-sm cc-text-secondary">
                                        {history.map(item => (
                                            <li key={`${item.period}-${item.paidAt}`} className="flex flex-wrap justify-between gap-2">
                                                <span className="capitalize cc-text-primary">{formatBillPeriod(item.period) ?? item.period}</span>
                                                <span>
                                                    {item.amount != null && `${money(item.amount)} · `}marcada el {formatFinanceDate(item.paidAt)}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </article>
                        );
                    })}

                    {!showForm && accounts.length > 0 && (
                        <Button type="button" variant="outline" onClick={() => openForm()} leadingIcon={<Plus className="h-4 w-4" />}>Agregar cuenta</Button>
                    )}
                </div>
            )}

            {showForm && (
                <form ref={formRef} onSubmit={save} className="space-y-4 rounded-2xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                    <h2 className="font-semibold cc-text-primary">{editing ? `Editar ${selectedProvider?.name ?? "cuenta"}` : "Agregar cuenta"}</h2>

                    <div className="rounded-xl border border-dashed p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                        <p className="text-sm font-semibold cc-text-primary">
                            {editing ? "¿Llegó una boleta nueva? Súbela y actualizamos vencimiento y monto." : "¿Tienes la boleta a mano? Súbela y completamos los datos."}
                        </p>
                        <p className="mt-0.5 text-xs cc-text-secondary">PDF de la empresa (hasta 3 MB) o una foto de la boleta en papel (hasta 4 MB). Se guardan solo los datos que confirmes, no el archivo.</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                            <label className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium ${readingBill || saving ? "pointer-events-none opacity-50" : ""}`}
                                style={{ borderColor: "var(--cc-border-default)", background: "var(--cc-bg-elevated)" }}>
                                <FileUp className="h-3.5 w-3.5" /> Subir PDF o foto
                                <input type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif" disabled={readingBill || saving}
                                    onChange={event => {
                                        const file = event.currentTarget.files?.[0];
                                        event.currentTarget.value = "";
                                        if (file) void readBill(file);
                                    }} />
                            </label>
                            <label className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium sm:hidden ${readingBill || saving ? "pointer-events-none opacity-50" : ""}`}
                                style={{ borderColor: "var(--cc-border-default)", background: "var(--cc-bg-elevated)" }}>
                                <Camera className="h-3.5 w-3.5" /> Tomar foto
                                <input type="file" className="sr-only" accept="image/*" capture="environment" disabled={readingBill || saving}
                                    onChange={event => {
                                        const file = event.currentTarget.files?.[0];
                                        event.currentTarget.value = "";
                                        if (file) void readBill(file);
                                    }} />
                            </label>
                        </div>
                        {readingBill && <p role="status" className="mt-2 flex items-center gap-1.5 text-sm cc-text-secondary"><Loader2 className="h-4 w-4 animate-spin" /> Leyendo boleta…</p>}
                        {billMessage && <p role="status" className="mt-2 text-sm cc-text-secondary">{billMessage}</p>}
                        {mismatch && (
                            <div role="alert" className="mt-2 space-y-2 text-sm">
                                <p className="cc-text-primary">
                                    La boleta dice <span className="font-mono font-semibold">{mismatch.customerNumber}</span> y la cuenta tiene <span className="font-mono font-semibold">{normalizeCustomerNumber(draft.customerNumber)}</span>.
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    <Button type="button" size="sm" onClick={() => applyBill(mismatch)}>Usar el de la boleta</Button>
                                    <Button type="button" size="sm" variant="outline" onClick={() => applyBill(mismatch, true)}>Mantener el mío</Button>
                                    <Button type="button" size="sm" variant="ghost" onClick={() => setMismatch(null)}>Era otra boleta</Button>
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Servicio">
                        {UTILITY_SERVICES.map(option => {
                            const Icon = SERVICE_ICONS[option];
                            const active = option === draft.service;
                            return (
                                <button key={option} type="button" role="radio" aria-checked={active} disabled={readingBill} onClick={() => chooseService(option)}
                                    className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm"
                                    style={{ borderColor: active ? "var(--cc-brand-500)" : "var(--cc-line)", color: active ? "var(--cc-brand-500)" : undefined }}>
                                    <Icon className="h-4 w-4" /> {UTILITY_SERVICE_LABELS[option]}
                                </button>
                            );
                        })}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <label className="space-y-1 text-xs cc-text-secondary">Empresa
                            <select value={draft.provider} disabled={readingBill} onChange={event => chooseProvider(event.target.value)} className={field} style={fieldStyle}>
                                {providersForService.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">{selectedProvider?.customerNumberLabel ?? "N° de cliente"}
                            <input required disabled={readingBill} value={draft.customerNumber} onChange={event => patch({ customerNumber: event.target.value })}
                                placeholder="Aparece en tu boleta" autoComplete="off" maxLength={40} className={field} style={fieldStyle} />
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">Vencimiento de la boleta
                            <input type="date" value={draft.billDueDate} disabled={readingBill} onChange={event => patch({ billDueDate: event.target.value })}
                                className={field} style={fieldStyle} />
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">Total a pagar ($)
                            <input type="number" inputMode="numeric" min={0} max={2147483647} step={1} value={draft.billAmount} disabled={readingBill}
                                onChange={event => patch({ billAmount: event.target.value })} placeholder="Ej: 32150" className={field} style={fieldStyle} />
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">Período de la boleta
                            <input type="month" value={draft.billPeriod} disabled={readingBill} onChange={event => patch({ billPeriod: event.target.value })}
                                className={field} style={fieldStyle} />
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">Día habitual de vencimiento
                            <input type="number" inputMode="numeric" min={1} max={31} value={draft.dueDay} onChange={event => patch({ dueDay: event.target.value })}
                                placeholder="Ej: 25" aria-invalid={Boolean(dueDayError)} className={field}
                                style={{ ...fieldStyle, borderColor: dueDayError ? "var(--cc-danger-fg)" : fieldStyle.borderColor }} />
                            <span className="block" style={{ color: dueDayError ? "var(--cc-danger-fg)" : undefined }}>
                                {dueDayError || "Con este día te avisamos cada mes, aunque no cargues la boleta."}
                            </span>
                        </label>
                        <label className="space-y-1 text-xs cc-text-secondary">Nombre (opcional)
                            <input value={draft.alias} maxLength={60} onChange={event => patch({ alias: event.target.value })} placeholder="Ej: Depto, casa de mi mamá"
                                className={field} style={fieldStyle} />
                        </label>
                    </div>
                    {selectedProvider && (
                        <details className="rounded-lg border p-3 text-sm cc-text-secondary" style={{ borderColor: "var(--cc-line)" }}>
                            <summary className="cursor-pointer font-semibold">¿Dónde encuentro el {selectedProvider.customerNumberLabel.toLowerCase()}?</summary>
                            <p className="mt-2">{selectedProvider.customerNumberLabel === "RUT del titular"
                                ? "Usa el RUT de la persona titular del servicio."
                                : "Está en la parte superior de la boleta, en el correo de facturación o en la sucursal virtual de la empresa. Si subes la boleta, lo leemos por ti."}</p>
                            <span className="mt-1 flex flex-wrap gap-x-4">
                                <a href={selectedProvider.lookupUrl ?? selectedProvider.payUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline"
                                    onClick={event => handleExternalLinkClick(event, selectedProvider.lookupUrl ?? selectedProvider.payUrl)}>
                                    {selectedProvider.lookupUrl ? "Buscarlo en" : "Abrir el portal de"} {selectedProvider.name}
                                </a>
                                {selectedProvider.billUrl && (
                                    <a href={selectedProvider.billUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline"
                                        onClick={event => selectedProvider.billUrl && handleExternalLinkClick(event, selectedProvider.billUrl)}>Pedir copia de la boleta</a>
                                )}
                            </span>
                        </details>
                    )}
                    <div className="flex gap-2">
                        <Button type="submit" disabled={saving || readingBill || !draft.customerNumber.trim() || Boolean(dueDayError)}>
                            {saving ? "Guardando…" : editing ? "Guardar cambios" : "Guardar cuenta"}
                        </Button>
                        <Button type="button" variant="ghost" disabled={readingBill || saving} onClick={closeForm}>Cancelar</Button>
                    </div>
                </form>
            )}

            <p className="text-xs cc-text-tertiary">
                El pago se hace en el portal de cada empresa. Al volver te preguntamos si pagaste, para llevar tu registro.
            </p>
        </div>
    );
}

function Summary({ summary, reminderNote }: {
    summary: { pending: number; total: number; withoutAmount: number; overdue: number; next?: { account: ResidentUtilityAccount; cycle: BillCycle }; paid: number };
    reminderNote: string;
}) {
    const nextProvider = summary.next ? findUtilityProvider(summary.next.account.provider)?.name ?? summary.next.account.provider : null;
    return (
        <section aria-label="Resumen" className="rounded-2xl border p-4 sm:p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
            {summary.pending === 0 ? (
                <p className="font-semibold cc-text-primary">Estás al día{summary.paid ? ` · ${summary.paid} ${summary.paid === 1 ? "cuenta pagada" : "cuentas pagadas"}` : ""}.</p>
            ) : (
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-wide cc-text-tertiary">Por pagar</p>
                        <p className="font-serif text-3xl leading-tight cc-text-primary">{summary.total > 0 ? money(summary.total) : `${summary.pending} ${summary.pending === 1 ? "cuenta" : "cuentas"}`}</p>
                        <p className="text-sm cc-text-secondary">
                            {summary.total > 0 && `${summary.pending} ${summary.pending === 1 ? "cuenta" : "cuentas"}`}
                            {summary.total > 0 && summary.withoutAmount > 0 && ` · ${summary.withoutAmount} sin monto`}
                        </p>
                    </div>
                    <div className="text-sm sm:text-right">
                        {summary.overdue > 0 && (
                            <p className="font-semibold" style={{ color: "var(--cc-danger-fg)" }}>{summary.overdue} {summary.overdue === 1 ? "vencida" : "vencidas"}</p>
                        )}
                        {summary.next?.cycle.dueDate && (
                            <p className="cc-text-secondary">
                                Próxima: <span className="font-semibold cc-text-primary">{nextProvider}</span>{" "}
                                {summary.next.cycle.days === 0 ? "vence hoy" : `en ${summary.next.cycle.days} ${summary.next.cycle.days === 1 ? "día" : "días"}`}
                            </p>
                        )}
                    </div>
                </div>
            )}
            <p className="mt-2 flex items-center gap-1.5 text-xs cc-text-tertiary"><BellRing className="h-3.5 w-3.5" /> {reminderNote}</p>
        </section>
    );
}
