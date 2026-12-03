"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { History } from "lucide-react";
import { UtilityReceiptControls } from "@/components/utilities/UtilityReceiptControls";
import { UtilityAccountsService } from "@/lib/api";
import { supportsUtilityReceipt, utilityReceiptKey, type UtilityReceiptKey } from "@/lib/utilities/receiptKeys";
import type { ResidentUtilityAccount } from "@/lib/types";
import { formatBillPeriod } from "@/lib/utilities/personalBill";
import { buildUtilityPaymentHistory } from "@/lib/utilities/paymentHistory";
import { UTILITY_SERVICE_LABELS } from "@/lib/utilities/providers";

const selectClass = "w-full rounded-lg border bg-transparent px-3 py-2 text-base cc-text-primary sm:text-sm";
const line = { borderColor: "var(--cc-line)" };
const money = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
const date = new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeZone: "UTC" });

export function UtilityPaymentHistory({ accounts }: { accounts: ResidentUtilityAccount[] }) {
    const [month, setMonth] = useState("");
    const [accountId, setAccountId] = useState("");
    const filters = useMemo(() => buildUtilityPaymentHistory(accounts), [accounts]);
    const hasPayments = filters.periods.length > 0;
    const [receipts, setReceipts] = useState<Set<string> | null>(null);
    const [receiptError, setReceiptError] = useState(false);
    const [receiptRequest, setReceiptRequest] = useState(0);
    useEffect(() => {
        if (!hasPayments) return;
        const request = new AbortController();
        UtilityAccountsService.listReceiptKeys(request.signal)
            .then(keys => {
                if (!request.signal.aborted) {
                    setReceipts(new Set(keys.map(utilityReceiptKey)));
                    setReceiptError(false);
                }
            })
            .catch(() => { if (!request.signal.aborted) setReceiptError(true); });
        return () => request.abort();
    }, [hasPayments, receiptRequest]);
    const onReceiptChanged = useCallback((key: UtilityReceiptKey, exists: boolean) => {
        setReceipts(previous => {
            const next = new Set(previous);
            if (exists) next.add(utilityReceiptKey(key));
            else next.delete(utilityReceiptKey(key));
            return next;
        });
    }, []);
    const selectedAccount = filters.options.some(option => option.id === accountId) ? accountId : "";
    const { months } = useMemo(() => !selectedAccount && !month ? filters : buildUtilityPaymentHistory(accounts, {
        accountId: selectedAccount, period: month,
    }), [selectedAccount, month, accounts, filters]);

    return (
        <section id="historial-pagos" aria-labelledby="utility-payment-history-title" className="scroll-mt-24 space-y-4 rounded-2xl border p-4 sm:p-5"
            style={{ ...line, background: "var(--cc-paper)" }}>
            <div className="space-y-1">
                <h2 id="utility-payment-history-title" className="flex items-center gap-2 font-semibold cc-text-primary">
                    <History className="h-4 w-4" aria-hidden="true" /> Historial de pagos
                </h2>
                <p className="text-sm cc-text-secondary">Pagos que registraste, agrupados por período de la cuenta. No son comprobantes ni confirmaciones del proveedor.</p>
            </div>
            {receiptError && (
                <p role="status" className="text-sm cc-text-secondary">
                    Los comprobantes no se pudieron cargar.{" "}
                    <button type="button" className="underline" onClick={() => { setReceiptError(false); setReceiptRequest(previous => previous + 1); }}>Reintentar</button>
                </p>
            )}
            {hasPayments && (
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm cc-text-secondary">
                        <span>Período</span>
                        <select className={selectClass} style={line} value={month} onChange={event => setMonth(event.target.value)}>
                            <option value="">Todos los períodos</option>
                            {month && !filters.periods.includes(month) && <option value={month}>{formatBillPeriod(month)}</option>}
                            {filters.periods.map(period => <option key={period} value={period}>{formatBillPeriod(period)}</option>)}
                        </select>
                    </label>
                    <label className="space-y-1 text-sm cc-text-secondary">
                        <span>Cuenta</span>
                        <select className={selectClass} style={line} value={selectedAccount} onChange={event => setAccountId(event.target.value)}>
                            <option value="">Todas las cuentas</option>
                            {filters.options.map(option => <option key={option.id} value={option.id}>{option.accountName}</option>)}
                        </select>
                    </label>
                </div>
            )}
            {months.length === 0 ? (
                <p role="status" className="rounded-lg p-3 text-sm cc-text-secondary" style={{ background: "var(--cc-paper-warm)" }}>
                    {filters.periods.length === 0 ? "Todavía no hay pagos registrados. Cuando marques una cuenta como pagada, su registro aparecerá aquí."
                        : "No hay registros con estos filtros."}
                </p>
            ) : (
                <div className="space-y-3">
                    {months.map(item => (
                        <section key={item.period} aria-label={formatBillPeriod(item.period) ?? item.period} className="rounded-xl border" style={line}>
                            <header className="flex flex-wrap items-start justify-between gap-2 rounded-t-xl p-3" style={{ background: "var(--cc-paper-warm)" }}>
                                <h3 className="font-semibold capitalize cc-text-primary">{formatBillPeriod(item.period)}</h3>
                                <div className="text-sm cc-text-secondary">
                                    {item.recordedTotal === null ? "Sin montos registrados" : (
                                        <>
                                            {item.missingAmounts ? "Subtotal registrado: " : "Total registrado: "}
                                            <strong className="cc-text-primary">{money.format(item.recordedTotal)}</strong>
                                        </>
                                    )}
                                    {item.missingAmounts > 0 && item.recordedTotal !== null && (
                                        <span className="block text-xs">{item.missingAmounts} {item.missingAmounts === 1 ? "pago sin monto" : "pagos sin monto"}</span>
                                    )}
                                </div>
                            </header>
                            <ul className="px-3">
                                {item.records.map((record, index) => (
                                    <li key={record.accountId} className={`flex flex-wrap justify-between gap-x-3 gap-y-1 py-3 text-sm ${index > 0 ? "border-t" : ""}`} style={line}>
                                        <div className="min-w-0 break-words">
                                            <p className="font-medium cc-text-primary">{record.accountName}</p>
                                            <p className="text-xs cc-text-secondary">{UTILITY_SERVICE_LABELS[record.service]}</p>
                                        </div>
                                        <div>
                                            <p className="font-medium cc-text-primary">{record.amount === null ? "Monto no registrado" : money.format(record.amount)}</p>
                                            <p className="text-xs cc-text-secondary">Registrado por ti{record.recordedOn && <> el <time dateTime={record.recordedOn}>{date.format(new Date(record.recordedOn + "T12:00:00Z"))}</time></>}</p>
                                        </div>
                                        {receipts && supportsUtilityReceipt(record.recordedAt) && (
                                            <div className="w-full">
                                                <UtilityReceiptControls
                                                    receiptKey={{ accountId: record.accountId, period: item.period, recordedAt: record.recordedAt }}
                                                    label={`${record.accountName}, ${formatBillPeriod(item.period)}`}
                                                    exists={receipts.has(utilityReceiptKey({ accountId: record.accountId, period: item.period, recordedAt: record.recordedAt }))}
                                                    onChanged={onReceiptChanged} />
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                    <p className="text-xs cc-text-tertiary">El historial conserva hasta 12 registros por cuenta. Puedes adjuntar hasta 24 comprobantes privados. Si desmarcas un pago, se quita su cuenta o el registro sale del historial, también se elimina el comprobante.</p>
                </div>
            )}
        </section>
    );
}
