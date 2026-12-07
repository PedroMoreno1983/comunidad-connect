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
import { UtilityPaymentHistory } from "@/components/utilities/UtilityPaymentHistory";
import { UtilityPaymentHandoff } from "@/components/utilities/UtilityPaymentHandoff";
import { UtilityAccountsService } from "@/lib/api";
import { todayInChile, formatFinanceDate } from "@/lib/finance/chileDates";
import { formatBillPeriod } from "@/lib/utilities/personalBill";
import { prepareBillUpload } from "@/lib/utilities/prepareBillPhoto";
import { handleExternalLinkClick } from "@/lib/native/externalBrowser";
import { compareBillCycles, currentBillCycle, summarizeBillCycles, type BillCycle } from "@/lib/utilities/billCycle";
import { paymentRecordReplacedBy, utilityReceiptKey } from "@/lib/utilities/receiptKeys";
import {
    UTILITY_PROVIDERS, UTILITY_SERVICES, UTILITY_SERVICE_LABELS, findUtilityProvider, normalizeCustomerNumber,
} from "@/lib/utilities/providers";
import type { PersonalBillExtract, PersonalBillService, ResidentUtilityAccount } from "@/lib/types";

const SERVICE_ICONS: Record<PersonalBillService, typeof Zap> = {
    electricity: Zap, water: Droplets, gas: Flame, internet: Wifi, highway: Route, mobile: Smartphone,
};
const field = "w-full min-w-0 rounded-lg border px-3 py-2 text-base sm:text-sm";
const fieldStyle = { borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" };
const money = (value: number) => `$${value.toLocaleString("es-CL")}`;

function acceptsCustomerId(label = "") {
    return /^(n°|código)/i.test(label) || label.toLowerCase().includes("código de cliente");
}

function statusText(cycle: BillCycle): string {
    if (cycle.paid) return "Pago registrado por ti";
    if (!cycle.dueDate || cycle.days === null) return "Sin fecha de vencimiento";
    if (cycle.source === "day") return "Vencimiento estimado: " + formatFinanceDate(cycle.dueDate);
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

const EMPTY_DRAFT: Draft = { service: "electricity", provider: "", customerNumber: "", alias: "", dueDay: "", billDueDate: "", billAmount: "", billPeriod: "" };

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
    const [candidate, setCandidate] = useState<PersonalBillExtract | null>(null);
    const [visionFile, setVisionFile] = useState<File | null>(null);
    const [remindersEnabled, setRemindersEnabled] = useState(false);
    const [confirmUnmarkId, setConfirmUnmarkId] = useState<string | null>(null);
    const [confirmReplaceId, setConfirmReplaceId] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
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

    const summary = useMemo(() => summarizeBillCycles(rows), [rows]);

    const providersForService = useMemo(() => UTILITY_PROVIDERS.filter(item => item.service === draft.service)
        .sort((a, b) => a.name.localeCompare(b.name, "es-CL")), [draft.service]);
    const selectedProvider = findUtilityProvider(draft.provider);
    const dueDayError = draft.dueDay !== "" && !(Number.isInteger(Number(draft.dueDay)) && Number(draft.dueDay) >= 1 && Number(draft.dueDay) <= 31)
        ? "Escribe un día del 1 al 31." : "";

    const patch = (changes: Partial<Draft>) => setDraft(current => ({ ...current, ...changes }));

    function chooseService(next: PersonalBillService) {
        if (next !== draft.service) patch({ service: next, provider: "", customerNumber: "" });
    }

    function chooseProvider(next: string) {
        if (next === draft.provider) return;
        patch({ provider: next, customerNumber: "" });
    }

    function openForm(account: ResidentUtilityAccount | null = null) {
        setEditing(account);
        setRemindersEnabled(account?.remindersEnabled ?? false);
        setDraft(account ? draftOf(account) : EMPTY_DRAFT);
        setBillMessage("");
        setCandidate(null);
        setVisionFile(null);
        setShowForm(true);
    }

    function closeForm() {
        setShowForm(false);
        setEditing(null);
        setCandidate(null);
        setVisionFile(null);
    }

    function applyBill(bill: PersonalBillExtract, account = editing) {
        const detected = bill.provider ? findUtilityProvider(bill.provider) : undefined;
        setEditing(account);
        setDraft(current => {
            const provider = account ? findUtilityProvider(account.provider) : detected;
            return {
                ...(account ? draftOf(account) : current),
                service: provider?.service ?? current.service,
                provider: provider?.id ?? "",
                customerNumber: account?.customerNumber ?? (acceptsCustomerId(provider?.customerNumberLabel) ? bill.customerNumber ?? "" : ""),
                billDueDate: bill.dueDate ?? "",
                billAmount: bill.amount != null ? String(bill.amount) : "",
                billPeriod: bill.servicePeriod ?? "",
            };
        });
        setCandidate(null);
        setBillMessage("Datos copiados al formulario. Puedes corregirlos antes de guardar.");
    }

    async function readBill(file: File, allowVision = false) {
        setReadingBill(true);
        setBillMessage("");
        setCandidate(null);
        setVisionFile(null);
        try {
            const prepared = await prepareBillUpload(file);
            const bill = await UtilityAccountsService.readBill(prepared, allowVision);
            if (!bill) {
                if (!allowVision) setVisionFile(prepared);
                else setBillMessage("No pudimos leer el archivo. Puedes ingresar los datos a mano.");
                return;
            }
            setCandidate(bill);
        } catch (error) {
            setBillMessage(error instanceof Error ? error.message : "No pudimos leer la boleta.");
        } finally {
            setReadingBill(false);
        }
    }

    const detectedProvider = candidate?.provider ? findUtilityProvider(candidate.provider) : undefined;
    const otherAccount = candidate && editing && (
        (detectedProvider && detectedProvider.id !== editing.provider)
        || (/^(n°|código)/i.test(findUtilityProvider(editing.provider)?.customerNumberLabel ?? "") && candidate.customerNumber
            && normalizeCustomerNumber(editing.customerNumber) !== normalizeCustomerNumber(candidate.customerNumber))
    );

    const matchCandidate = candidate && !editing && acceptsCustomerId(detectedProvider?.customerNumberLabel)
        ? findExisting(detectedProvider?.id, candidate.customerNumber) : undefined;
    const duplicateDraft = !editing ? findExisting(draft.provider, draft.customerNumber) : undefined;

    function findExisting(provider: string | undefined, customer: string | null) {
        const normalized = normalizeCustomerNumber(customer);
        return provider && normalized
            ? accounts.find(account => account.provider === provider && normalizeCustomerNumber(account.customerNumber) === normalized)
            : undefined;
    }

    async function save(event: React.FormEvent) {
        event.preventDefault();
        if (duplicateDraft || dueDayError || !draft.provider || candidate || visionFile || readingBill || saving) return;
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
                : await UtilityAccountsService.create({ ...values, remindersEnabled });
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
        if (!cycle.dueDate && !cycle.period) return;
        const changes = cycle.source === "bill" && cycle.dueDate
            ? { paidBillDueDate: cycle.paid ? null : cycle.dueDate }
            : { paidPeriod: cycle.paid ? null : cycle.period };
        void update(account, changes, cycle.paid ? "Pago desmarcado" : "Pago registrado por ti");
    }

    /**
     * Un pago nuevo reemplaza al del mismo mes y su comprobante se borra:
     * si ese registro tiene comprobante, se pide confirmación antes.
     */
    async function recordPayment(account: ResidentUtilityAccount, cycle: BillCycle) {
        setReturnPromptId(null);
        const replaced = paymentRecordReplacedBy(account, cycle);
        if (replaced) {
            setBusyId(account.id);
            let hasReceipt: boolean;
            try {
                const keys = await UtilityAccountsService.listReceiptKeys();
                hasReceipt = keys.some(key => utilityReceiptKey(key) === utilityReceiptKey(replaced));
            } catch {
                // Si no se puede comprobar, se pregunta igual: borrar un comprobante no se deshace.
                hasReceipt = true;
            } finally {
                setBusyId(null);
            }
            if (hasReceipt) {
                setConfirmReplaceId(account.id);
                return;
            }
        }
        togglePaid(account, cycle);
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
            toast({ title: "Tu navegador no pudo copiar el dato", description: "Puedes seleccionarlo en la cuenta o al abrir el paso de pago." });
        }
    }

    /**
     * En la web el enlace abre una pestaña y la vuelta se detecta con
     * visibilitychange. En la app nativa se abre el navegador integrado y la
     * vuelta llega cuando la persona lo cierra.
     */
    function goPay(event: React.MouseEvent<HTMLAnchorElement>, account: ResidentUtilityAccount, url: string) {
        setReturnPromptId(null);
        const native = handleExternalLinkClick(event, url, () => setReturnPromptId(account.id));
        setPaymentOutId(native ? null : account.id);
    }

    const reminderNote = accounts.some(account => account.remindersEnabled)
        ? `Para las cuentas con avisos activos, te avisamos ${reminderChannel === "email" ? "por correo" : "en la app"} 3 días antes y el día del vencimiento.`
        : "Los avisos están apagados. Puedes activarlos por cuenta.";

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

            {!showForm && (
                <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => openForm()} leadingIcon={<FileUp className="h-4 w-4" />}>Cargar boleta</Button>
                    <Button type="button" variant="outline" onClick={() => {
                        openForm();
                        requestAnimationFrame(() => formRef.current?.querySelector<HTMLSelectElement>("select")?.focus());
                    }} leadingIcon={<Plus className="h-4 w-4" />}>Ingresar a mano</Button>
                    {accounts.length > 0 && (
                        <a href="#historial-pagos" className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-medium cc-text-secondary hover:underline">
                            <History className="h-4 w-4" aria-hidden="true" /> Ver historial de pagos
                        </a>
                    )}
                </div>
            )}

            {loading ? (
                <div className="space-y-3" aria-busy="true" aria-label="Cargando cuentas">
                    <SkeletonCard /><SkeletonCard />
                </div>
            ) : accounts.length === 0 && !showForm ? (
                <EmptyState
                    icon={<Zap className="h-6 w-6" />}
                    title="Aún no registras cuentas"
                    description="Sube tu primera boleta o agrega una cuenta a mano. Puedes activar avisos de vencimiento."
                />
            ) : (
                <div className="space-y-3">
                    {accounts.length > 0 && <Summary summary={summary} reminderNote={reminderNote} />}

                    {rows.map(({ account, cycle }) => {
                        const target = findUtilityProvider(account.provider);
                        const Icon = SERVICE_ICONS[account.service];
                        const busy = busyId === account.id;
                        const alert = cycle.state === "overdue" || cycle.state === "today" || cycle.state === "soon";
                        const canRecordPayment = Boolean(cycle.dueDate || cycle.period);
                        return (
                            <article key={account.id} className="rounded-2xl border p-4 sm:p-5"
                                style={{ borderColor: alert ? statusColor(cycle) : "var(--cc-line)", background: "var(--cc-paper)" }}>
                                {returnPromptId === account.id && !cycle.paid && (
                                    <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm"
                                        style={{ background: "var(--cc-paper-warm)" }}>
                                        <span className="font-semibold cc-text-primary">¿Pudiste pagar en {target?.name ?? "el portal"}?</span>
                                        <span className="flex gap-2">
                                            {canRecordPayment
                                                ? <Button type="button" size="sm" disabled={busy} onClick={() => void recordPayment(account, cycle)} leadingIcon={<Check className="h-3.5 w-3.5" />}>Sí, ya pagué</Button>
                                                : <Button type="button" size="sm" onClick={() => { setReturnPromptId(null); openForm(account); }}>Completar datos</Button>}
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
                                                <span className="select-text break-all font-mono font-semibold cc-text-primary">{account.customerNumber}</span>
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
                                                <UtilityPaymentHandoff provider={target} customerNumber={account.customerNumber}
                                                    onOpenPortal={event => goPay(event, account, target.payUrl)} />
                                            )}
                                            {cycle.paid && confirmUnmarkId === account.id ? (
                                                <div className="space-y-1">
                                                    <p className="text-xs cc-text-secondary">Si desmarcas el pago, también se eliminará su comprobante adjunto, si tiene uno.</p>
                                                    <div className="flex flex-wrap gap-2">
                                                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
                                                            setConfirmUnmarkId(null);
                                                            togglePaid(account, cycle);
                                                        }}>Sí, desmarcar</Button>
                                                        <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmUnmarkId(null)}>Cancelar</Button>
                                                    </div>
                                                </div>
                                            ) : !cycle.paid && confirmReplaceId === account.id ? (
                                                <div className="space-y-1">
                                                    <p className="text-xs cc-text-secondary">
                                                        Ya registraste un pago de {formatBillPeriod(paymentRecordReplacedBy(account, cycle)?.period ?? null) ?? "este mes"} con comprobante adjunto.
                                                        Si registras este pago, reemplaza al anterior y su comprobante se eliminará.
                                                    </p>
                                                    <div className="flex flex-wrap gap-2">
                                                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
                                                            setConfirmReplaceId(null);
                                                            togglePaid(account, cycle);
                                                        }}>Sí, registrar</Button>
                                                        <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmReplaceId(null)}>Cancelar</Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <Button type="button" size="sm" variant={cycle.paid ? "ghost" : "outline"} disabled={busy}
                                                    onClick={() => {
                                                        if (cycle.paid) setConfirmUnmarkId(account.id);
                                                        else if (canRecordPayment) void recordPayment(account, cycle);
                                                        else openForm(account);
                                                    }}
                                                    leadingIcon={cycle.paid ? undefined : <Check className="h-3.5 w-3.5" />}>
                                                    {cycle.paid ? "Deshacer marca" : canRecordPayment ? "Registrar pago" : "Completar fecha o período"}
                                                </Button>
                                            )}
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
                                    {target?.billUrl && (
                                        <a href={target.billUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 hover:underline"
                                            onClick={event => target.billUrl && handleExternalLinkClick(event, target.billUrl)}>
                                            <ExternalLink className="h-3.5 w-3.5" /> Ver boleta en {target.name}
                                        </a>
                                    )}
                                    {confirmDeleteId === account.id ? (
                                        <span className="ml-auto flex flex-wrap items-center gap-2">
                                            <span className="cc-text-primary">¿Quitar esta cuenta, su historial y sus comprobantes?</span>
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

                            </article>
                        );
                    })}

                </div>
            )}

            {showForm && (
                <form ref={formRef} onSubmit={save} className="space-y-4 rounded-2xl border p-4 sm:p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                    <h2 className="font-semibold cc-text-primary">{editing ? `Editar ${selectedProvider?.name ?? "cuenta"}` : "Agregar cuenta"}</h2>

                    <div className="rounded-xl border border-dashed p-4" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
                        <p className="text-sm font-semibold cc-text-primary">
                            {editing ? "¿Llegó una boleta nueva? Cárgala para revisar vencimiento y monto." : "1. Carga una boleta"}
                        </p>
                        <p className="mt-0.5 text-xs cc-text-secondary">PDF de hasta 3 MB o foto de hasta 4 MB. Convive no guarda el archivo; tú decides qué datos guardar.</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                            <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 ${readingBill || saving ? "pointer-events-none opacity-50" : ""}`}
                                style={{ borderColor: "var(--cc-border-default)", background: "var(--cc-bg-elevated)" }}>
                                <FileUp className="h-3.5 w-3.5" /> Subir PDF o foto
                                <input type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif" disabled={readingBill || saving}
                                    onChange={event => {
                                        const file = event.currentTarget.files?.[0];
                                        event.currentTarget.value = "";
                                        if (file) void readBill(file);
                                    }} />
                            </label>
                            <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 sm:hidden ${readingBill || saving ? "pointer-events-none opacity-50" : ""}`}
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
                        {visionFile && (
                            <div className="mt-3 space-y-2 text-sm" role="group" aria-label="Autorizar lectura asistida">
                                <p className="cc-text-primary">Para leer una foto o un PDF sin texto, se enviará el archivo a Google Gemini. Puedes seguir sin enviarlo.</p>
                                <div className="flex flex-wrap gap-2">
                                    <Button type="button" size="sm" onClick={() => void readBill(visionFile, true)}>Autorizar y leer</Button>
                                    <Button type="button" size="sm" variant="outline" onClick={() => setVisionFile(null)}>Ingresar a mano</Button>
                                </div>
                            </div>
                        )}
                        {candidate && (
                            <section className="mt-4 space-y-3 rounded-lg border p-3" aria-label="Datos detectados" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
                                <h3 className="text-sm font-semibold cc-text-primary">2. Revisa lo que encontramos</h3>
                                <dl className="grid grid-cols-2 gap-2 text-sm">
                                    {[
                                        ["Empresa", detectedProvider?.name ?? candidate.company],
                                        ["N° de cliente", candidate.customerNumber],
                                        ["Total", candidate.amount != null ? money(candidate.amount) : null],
                                        ["Vencimiento", candidate.dueDate ? formatFinanceDate(candidate.dueDate) : null],
                                        ["Período", formatBillPeriod(candidate.servicePeriod)],
                                    ].map(([label, value]) => (
                                        <div key={label} className="min-w-0">
                                            <dt className="text-xs cc-text-secondary">{label}</dt>
                                            <dd className="break-words font-medium cc-text-primary">{value || "No detectado"}</dd>
                                        </div>
                                    ))}
                                </dl>
                                {otherAccount
                                    ? <p role="alert" className="text-sm cc-text-primary">La empresa o el número no coincide con esta cuenta. No usaremos esta boleta para reemplazar sus datos.</p>
                                    : <p className="text-xs cc-text-secondary">{!detectedProvider ? "No pudimos vincular la empresa. Selecciónala en el formulario. " : ""}La lectura no es una verificación del proveedor.</p>}
                                <div className="flex flex-wrap gap-2">
                                    {!otherAccount && <Button type="button" size="sm" onClick={() => applyBill(candidate, matchCandidate ?? editing)}>
                                        {matchCandidate ? "Usar en la cuenta existente" : "Usar estos datos"}
                                    </Button>}
                                    <Button type="button" variant="outline" size="sm" onClick={() => setCandidate(null)}>Descartar lectura</Button>
                                </div>
                            </section>
                        )}
                    </div>

                    <h3 className="text-sm font-semibold cc-text-primary">Datos de la cuenta</h3>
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
                                <option value="" disabled>Selecciona la empresa</option>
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
                                        onClick={event => selectedProvider.billUrl && handleExternalLinkClick(event, selectedProvider.billUrl)}>Consultar boleta en {selectedProvider.name}</a>
                                )}
                            </span>
                        </details>
                    )}
                    {!editing && (
                        <label className="flex items-start gap-2 text-sm cc-text-primary">
                            <input type="checkbox" className="mt-1" checked={remindersEnabled} onChange={event => setRemindersEnabled(event.target.checked)} />
                            Activar avisos de vencimiento {reminderChannel === "email" ? "por correo" : "en la app"}
                        </label>
                    )}
                    {duplicateDraft && !candidate && !visionFile && (
                        <div role="status" className="flex flex-wrap items-center gap-2 text-sm cc-text-secondary">
                            Esta cuenta ya está registrada.
                            <Button type="button" size="sm" variant="outline" onClick={() => {
                                openForm(duplicateDraft);
                                setBillMessage("Abrimos la cuenta existente. Si tienes una boleta nueva, cárgala aquí para revisarla.");
                            }}>Editar la cuenta existente</Button>
                        </div>
                    )}
                    <div className="flex gap-2">
                        <Button type="submit" disabled={saving || readingBill || Boolean(duplicateDraft) || Boolean(candidate || visionFile) || !draft.provider || !draft.customerNumber.trim() || Boolean(dueDayError)}>
                            {saving ? "Guardando…" : editing ? "Guardar cambios" : "Guardar cuenta"}
                        </Button>
                        <Button type="button" variant="ghost" disabled={readingBill || saving} onClick={closeForm}>Cancelar</Button>
                    </div>
                </form>
            )}

            {!loading && accounts.length > 0 && <UtilityPaymentHistory accounts={accounts} />}
            <PersonalBillInbox onAccountsChanged={() => void load()} />
            <p className="text-xs cc-text-tertiary">
                Pagas fuera de Convive, en el portal de cada empresa. Convive no consulta tu saldo ni confirma el pago; puedes registrarlo al volver.
            </p>
        </div>
    );
}

function Summary({ summary, reminderNote }: {
    summary: ReturnType<typeof summarizeBillCycles<{ account: ResidentUtilityAccount; cycle: BillCycle }>>;
    reminderNote: string;
}) {
    const next = summary.next;
    const nextProvider = next ? findUtilityProvider(next.account.provider)?.name ?? next.account.provider : null;
    return (
        <section aria-label="Resumen" className="rounded-2xl border p-4 sm:p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>
            {summary.pending === 0 ? (
                <p className="font-semibold cc-text-primary">No hay boletas pendientes registradas.</p>
            ) : (
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-wide cc-text-tertiary">Boletas pendientes registradas</p>
                        {summary.total > 0 && <p className="font-serif text-3xl leading-tight cc-text-primary">{money(summary.total)}</p>}
                        <p className="text-sm cc-text-secondary">
                            {summary.pending} {summary.pending === 1 ? "boleta" : "boletas"}
                            {summary.withoutAmount > 0 && " · " + summary.withoutAmount + " sin monto"}
                            {summary.undated > 0 && " · " + summary.undated + " sin vencimiento"}
                        </p>
                    </div>
                    {summary.overdue > 0 && (
                        <p className="text-sm font-semibold" style={{ color: "var(--cc-danger-fg)" }}>{summary.overdue} {summary.overdue === 1 ? "vencida" : "vencidas"}</p>
                    )}
                </div>
            )}
            {next?.cycle.dueDate && (
                <p className="mt-2 text-sm cc-text-secondary">
                    {next.cycle.source === "day" ? "Próxima fecha estimada" : "Próximo vencimiento registrado"}: {nextProvider} · {formatFinanceDate(next.cycle.dueDate)}
                </p>
            )}
            <p className="mt-2 flex items-center gap-1.5 text-xs cc-text-tertiary"><BellRing className="h-3.5 w-3.5" /> {reminderNote}</p>
        </section>
    );
}
