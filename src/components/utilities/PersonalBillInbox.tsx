"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, Mail, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { UtilityAccountsService } from "@/lib/api";
import { formatBillPeriod } from "@/lib/utilities/personalBill";
import { UTILITY_PROVIDERS, UTILITY_SERVICE_LABELS, findUtilityProvider } from "@/lib/utilities/providers";
import type { ResidentBillProposal } from "@/lib/types";

const field = "w-full rounded-lg border px-3 py-2 text-sm";
const fieldStyle = { borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" };

type Draft = { provider: string; customerNumber: string; amount: string; dueDate: string; servicePeriod: string };

function draftFrom(proposal: ResidentBillProposal): Draft {
    return {
        provider: proposal.provider ?? "",
        customerNumber: proposal.customerNumber ?? "",
        amount: proposal.amount?.toString() ?? "",
        dueDate: proposal.dueDate ?? "",
        servicePeriod: proposal.servicePeriod ?? "",
    };
}

/**
 * Dirección privada para reenviar boletas y las propuestas que llegan,
 * pendientes de que el titular las confirme.
 */
export function PersonalBillInbox({ onAccountsChanged }: { onAccountsChanged: () => void }) {
    const { toast } = useToast();
    const [address, setAddress] = useState<string | null>(null);
    const [proposals, setProposals] = useState<ResidentBillProposal[]>([]);
    const [drafts, setDrafts] = useState<Record<string, Draft>>({});
    const [loading, setLoading] = useState(true);
    const [unavailable, setUnavailable] = useState(false);
    const [rotating, setRotating] = useState(false);
    const [confirmRotate, setConfirmRotate] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const inbox = await UtilityAccountsService.getInbox();
            setAddress(inbox.address);
            setProposals(inbox.proposals);
            setDrafts(Object.fromEntries(inbox.proposals.map(item => [item.id, draftFrom(item)])));
            setUnavailable(false);
        } catch {
            setUnavailable(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);

    async function copyAddress() {
        if (!address) return;
        try {
            await navigator.clipboard.writeText(address);
            toast({ title: "Dirección copiada", description: "Pégala al reenviar la boleta desde tu correo." });
        } catch {
            toast({ title: "Copia esta dirección", description: address });
        }
    }

    async function rotate() {
        setRotating(true);
        try {
            const next = await UtilityAccountsService.rotateInbox();
            setAddress(next.address);
            setConfirmRotate(false);
            toast({ title: "Dirección nueva", description: "La anterior ya no recibe boletas. Copia la nueva." });
        } catch (error) {
            toast({ title: "No se cambió la dirección", description: error instanceof Error ? error.message : "", variant: "destructive" });
        } finally {
            setRotating(false);
        }
    }

    function edit(id: string, changes: Partial<Draft>) {
        setDrafts(current => ({ ...current, [id]: { ...current[id], ...changes } }));
    }

    async function confirm(proposal: ResidentBillProposal) {
        const draft = drafts[proposal.id];
        if (!draft?.provider || !draft.customerNumber.trim()) {
            toast({ title: "Falta un dato", description: "Elige la empresa y el número de cliente antes de confirmar.", variant: "destructive" });
            return;
        }
        setBusyId(proposal.id);
        try {
            await UtilityAccountsService.confirmProposal(proposal.id, {
                provider: draft.provider,
                customerNumber: draft.customerNumber,
                amount: draft.amount === "" ? null : Number(draft.amount),
                dueDate: draft.dueDate || null,
                servicePeriod: draft.servicePeriod || null,
            });
            setProposals(current => current.filter(item => item.id !== proposal.id));
            toast({ title: "Boleta confirmada", description: "Quedó en tus cuentas. La administración no ve estos datos." });
            onAccountsChanged();
        } catch (error) {
            toast({ title: "No se confirmó", description: error instanceof Error ? error.message : "", variant: "destructive" });
        } finally {
            setBusyId(null);
        }
    }

    async function discard(proposal: ResidentBillProposal) {
        setBusyId(proposal.id);
        try {
            await UtilityAccountsService.discardProposal(proposal.id);
            setProposals(current => current.filter(item => item.id !== proposal.id));
        } catch (error) {
            toast({ title: "No se descartó", description: error instanceof Error ? error.message : "", variant: "destructive" });
        } finally {
            setBusyId(null);
        }
    }

    if (loading) {
        return <p className="text-sm cc-text-secondary"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" /> Cargando tu correo de boletas…</p>;
    }

    return (
        <section className="w-full space-y-4 rounded-2xl border p-5" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper)" }}>
            <div className="flex items-start gap-3">
                <Mail className="mt-0.5 h-5 w-5 shrink-0 cc-text-secondary" />
                <div className="min-w-0 flex-1 space-y-2">
                    <h2 className="font-semibold cc-text-primary">Reenviar boletas desde tu correo</h2>
                    {address && (
                        <p className="text-base leading-relaxed cc-text-secondary">
                            Reenvía a esta dirección las boletas que te llegan de Enel, Aguas Andinas, Metrogas u otra empresa.
                            Cuando lleguen, puedes revisar y confirmar los datos aquí. Los escaneos o fotos reenviados se leen con Google Gemini.
                        </p>
                    )}
                </div>
            </div>
            {unavailable ? (
                <p className="text-sm cc-text-secondary">No pudimos mostrar tu dirección de reenvío. El resto de tus cuentas sigue disponible.</p>
            ) : address ? (
                <div className="flex w-full flex-col gap-3 lg:flex-row lg:items-center">
                    <p className="min-w-0 flex-1 break-all rounded-lg border px-3 py-2 text-base" style={{ borderColor: "var(--cc-line)", background: "var(--cc-paper-warm)" }}>{address}</p>
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" onClick={() => void copyAddress()} leadingIcon={<Copy className="h-4 w-4" />}>Copiar</Button>
                        {confirmRotate ? (
                            <>
                                <Button type="button" variant="outline" disabled={rotating} onClick={() => void rotate()}>{rotating ? "Cambiando…" : "Sí, generar otra"}</Button>
                                <Button type="button" variant="ghost" disabled={rotating} onClick={() => setConfirmRotate(false)}>Cancelar</Button>
                            </>
                        ) : (
                            <Button type="button" variant="ghost" onClick={() => setConfirmRotate(true)} leadingIcon={<RefreshCw className="h-4 w-4" />}>Generar otra dirección</Button>
                        )}
                    </div>
                </div>
            ) : (
                <p className="text-base leading-relaxed cc-text-secondary">El reenvío por correo todavía no está activo. Mientras tanto puedes subir el PDF o una foto de la boleta.</p>
            )}
            {confirmRotate && <p className="text-sm cc-text-secondary">La dirección anterior deja de recibir boletas. Las que ya llegaron siguen aquí.</p>}

            {proposals.length > 0 && (
                <div className="space-y-4">
                    <h3 className="font-semibold cc-text-primary">Por confirmar</h3>
                    {proposals.map(proposal => {
                        const draft = drafts[proposal.id] ?? draftFrom(proposal);
                        const period = formatBillPeriod(draft.servicePeriod);
                        const linked = proposal.accountId ? "Coincide con una cuenta que ya guardaste." : proposal.ambiguousAccount ? "El número coincide con más de una cuenta. Elige la empresa correcta." : "No coincide con una cuenta guardada: al confirmar se crea.";
                        return (
                            <article key={proposal.id} className="w-full space-y-3 rounded-xl border p-4" style={{ borderColor: "var(--cc-line)" }}>
                                <p className="font-semibold cc-text-primary">{proposal.company || proposal.subject || proposal.fileName}</p>
                                <p className="text-sm cc-text-secondary">{linked}{period ? ` Período ${period}.` : ""}</p>
                                {proposal.note && <p className="text-sm cc-text-secondary">{proposal.note}</p>}
                                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                                    <label className="space-y-1 text-xs cc-text-secondary">Empresa
                                        <select value={draft.provider} disabled={busyId === proposal.id} onChange={event => edit(proposal.id, { provider: event.target.value })} className={field} style={fieldStyle}>
                                            <option value="">Elegir</option>
                                            {UTILITY_PROVIDERS.map(item => (
                                                <option key={item.id} value={item.id}>{item.name} · {UTILITY_SERVICE_LABELS[item.service]}</option>
                                            ))}
                                        </select>
                                    </label>
                                    <label className="space-y-1 text-xs cc-text-secondary">{findUtilityProvider(draft.provider)?.customerNumberLabel ?? "N° de cliente"}
                                        <input value={draft.customerNumber} disabled={busyId === proposal.id} maxLength={40} onChange={event => edit(proposal.id, { customerNumber: event.target.value })} className={field} style={fieldStyle} />
                                    </label>
                                    <label className="space-y-1 text-xs cc-text-secondary">Vencimiento
                                        <input type="date" value={draft.dueDate} disabled={busyId === proposal.id} onChange={event => edit(proposal.id, { dueDate: event.target.value })} className={field} style={fieldStyle} />
                                    </label>
                                    <label className="space-y-1 text-xs cc-text-secondary">Total ($)
                                        <input type="number" min={0} max={2147483647} step={1} value={draft.amount} disabled={busyId === proposal.id} onChange={event => edit(proposal.id, { amount: event.target.value })} className={field} style={fieldStyle} />
                                    </label>
                                    <label className="space-y-1 text-xs cc-text-secondary">Período
                                        <input type="month" value={draft.servicePeriod} disabled={busyId === proposal.id} onChange={event => edit(proposal.id, { servicePeriod: event.target.value })} className={field} style={fieldStyle} />
                                    </label>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <Button type="button" disabled={busyId === proposal.id} onClick={() => void confirm(proposal)}>Confirmar</Button>
                                    <Button type="button" variant="ghost" disabled={busyId === proposal.id} onClick={() => void discard(proposal)}>Descartar</Button>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
