"use client";

import { useState } from "react";
import { Download, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { UtilityAccountsService } from "@/lib/api";
import { UTILITY_RECEIPT_ACCEPT, UTILITY_RECEIPT_LIMIT, type UtilityReceiptKey } from "@/lib/utilities/receiptKeys";

export function UtilityReceiptControls({ receiptKey, label, exists, onChanged }: {
    receiptKey: UtilityReceiptKey;
    label: string;
    exists: boolean;
    onChanged: (key: UtilityReceiptKey, exists: boolean) => void;
}) {
    const [file, setFile] = useState<File | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    async function changeReceipt(remove: boolean) {
        if (busy || (!remove && !file)) return;
        setBusy(true);
        setMessage("");
        try {
            if (remove) await UtilityAccountsService.removeReceipt(receiptKey);
            else if (file) await UtilityAccountsService.addReceipt(receiptKey, file);
            onChanged(receiptKey, !remove);
            setMessage(remove ? "Comprobante eliminado." : "Comprobante privado guardado.");
            setFile(null);
            setDeleting(false);
        } catch (error) {
            setMessage(error instanceof Error ? error.message : "No se pudo cambiar el comprobante.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="mt-1 space-y-1.5 text-xs cc-text-secondary">
            <div className="flex flex-wrap items-center gap-2">
                {exists ? (
                    <>
                        <a download href={UtilityAccountsService.receiptUrl(receiptKey)}
                            aria-label={`Descargar comprobante de ${label}`} className="inline-flex min-h-9 items-center gap-1 font-medium underline">
                            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Descargar comprobante
                        </a>
                        {deleting ? (
                            <>
                                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void changeReceipt(true)}>Sí, eliminar comprobante</Button>
                                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDeleting(false)}>Cancelar</Button>
                            </>
                        ) : (
                            <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`Eliminar comprobante de ${label}`}
                                onClick={() => { setDeleting(true); setMessage(""); }}>Eliminar</Button>
                        )}
                    </>
                ) : file ? (
                    <>
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void changeReceipt(false)}>
                            {busy ? "Guardando…" : "Guardar comprobante"}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setFile(null); setMessage(""); }}>Cancelar</Button>
                    </>
                ) : (
                    <label className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md font-medium underline focus-within:outline">
                        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" /> Adjuntar comprobante privado
                        <input type="file" className="sr-only" accept={UTILITY_RECEIPT_ACCEPT} aria-label={`Adjuntar comprobante de ${label}`}
                            onChange={event => {
                                const chosen = event.currentTarget.files?.[0];
                                event.currentTarget.value = "";
                                setMessage("");
                                if (!chosen) return;
                                if (!chosen.size || chosen.size > UTILITY_RECEIPT_LIMIT) {
                                    setMessage("Selecciona un PDF, JPG o PNG de hasta 1,5 MB.");
                                    return;
                                }
                                setFile(chosen);
                            }} />
                    </label>
                )}
            </div>
            {file && <p className="break-all">{file.name} · Solo tú podrás descargarlo.</p>}
            {message && <p role="status">{message}</p>}
        </div>
    );
}
