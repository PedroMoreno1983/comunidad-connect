"use client";

import { useRef, useState, type MouseEvent } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { portalPaymentIdentifier } from "@/lib/utilities/providers";
import type { UtilityProvider } from "@/lib/types";

export function UtilityPaymentHandoff({ provider, customerNumber, onOpenPortal }: {
    provider: UtilityProvider;
    customerNumber: string;
    onOpenPortal: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
    const [open, setOpen] = useState(false);
    const [copyStatus, setCopyStatus] = useState<"ready" | "copied" | "blocked">("ready");
    const field = useRef<HTMLInputElement>(null);
    const identifier = portalPaymentIdentifier(provider.id, customerNumber);

    async function copy() {
        try {
            await navigator.clipboard.writeText(identifier);
            setCopyStatus("copied");
        } catch {
            field.current?.focus();
            field.current?.select();
            setCopyStatus("blocked");
        }
    }

    return (
        <Dialog open={open} onOpenChange={value => {
            setOpen(value);
            if (value) setCopyStatus("ready");
        }}>
            <DialogTrigger asChild>
                <Button type="button" size="sm" leadingIcon={<ExternalLink className="h-4 w-4" />}>
                    Ir a pagar en {provider.name}
                </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto">
                <DialogTitle className="pr-8">Pagar en {provider.name}</DialogTitle>
                <DialogDescription className="cc-text-secondary">
                    Copia tu dato de pago, abre el portal y pégalo donde te lo pidan. Revisa la cuenta y el monto antes de confirmar en la empresa.
                </DialogDescription>
                <label className="grid gap-1.5 text-sm font-medium cc-text-secondary">
                    {provider.customerNumberLabel}
                    <input ref={field} value={identifier} readOnly autoComplete="off"
                        onFocus={event => event.currentTarget.select()}
                        className="min-h-11 w-full min-w-0 rounded-lg border border-[var(--cc-line)] bg-[var(--cc-paper-warm)] px-3 font-mono text-base cc-text-primary" />
                </label>
                {identifier !== customerNumber && <p className="text-xs cc-text-secondary">
                    El portal pide el número sin guion ni dígito verificador. No cambiamos el dato guardado.
                </p>}
                <p role="status" className="min-h-5 text-sm cc-text-secondary">
                    {copyStatus === "copied" ? "Copiado. Ya puedes pegarlo en el portal."
                        : copyStatus === "blocked" ? "No se pudo copiar automáticamente. Mantén pulsado el dato para copiarlo o usa Ctrl+C (⌘+C en Mac)." : null}
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" onClick={() => void copy()} leadingIcon={<Copy className="h-4 w-4" />}>
                        {copyStatus === "copied" ? "Copiar de nuevo" : "Copiar dato de pago"}
                    </Button>
                    <a href={provider.payUrl} target="_blank" rel="noopener noreferrer"
                        onClick={event => {
                            onOpenPortal(event);
                            setOpen(false);
                        }}
                        className="inline-flex min-h-11 items-center gap-2 rounded-md bg-[var(--cc-brand-500)] px-3 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2">
                        Abrir portal de {provider.name} <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                </div>
            </DialogContent>
        </Dialog>
    );
}
