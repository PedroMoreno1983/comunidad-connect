"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { PersonalTechnicianService } from "@/lib/api";
import type { ServiceProvider } from "@/lib/types";

export function PersonalTechnicianRequest({ provider }: { provider: ServiceProvider }) {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    async function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setError("");
        try {
            await PersonalTechnicianService.create({
                providerId: provider.id,
                commune: String(form.get("commune") ?? ""),
                description: String(form.get("description") ?? ""),
                phone: String(form.get("phone") ?? ""),
                preferredDate: String(form.get("date") ?? ""),
                preferredTime: String(form.get("time") ?? ""),
                sharePhoneOnHire: form.get("share") === "on",
            });
            setOpen(false);
            router.push("/services/my-requests/personal");
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No se pudo enviar.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <section aria-labelledby="personal-booking" className="rounded-2xl border border-default bg-surface p-5">
            <h2 id="personal-booking" className="text-lg font-semibold cc-text-primary">Contrata desde Convive</h2>
            {provider.acceptsPersonalJobs ? (
                <>
                    <p className="my-2 text-sm cc-text-secondary">Pide una cotización, revisa el precio y el horario, y elige si quieres contratar. No se cobra en Convive.</p>
                    <Button variant="primary" style={{ background: "var(--cc-copper)", color: "#fff" }} onClick={() => { setOpen(true); setError(""); }}>Pedir cotización</Button>
                </>
            ) : (
                <p className="mt-2 text-sm cc-text-secondary">Este perfil todavía no recibe cotizaciones personales en Convive. Solo participan técnicos verificados que activan esta opción.</p>
            )}
            <Link href="/services/my-requests/personal" className="ml-0 mt-3 block w-fit text-sm font-semibold text-copper">Mis solicitudes personales</Link>
            <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
                <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>Pedir cotización a {provider.name}</DialogTitle>
                        <DialogDescription>Enviaremos el trabajo, la comuna y tu horario preferido a este técnico. La visita no se confirma hasta que aceptes su propuesta.</DialogDescription>
                    </DialogHeader>
                    <form className="space-y-3" onSubmit={submit}>
                        <label className="block text-sm">Comuna
                            <Input name="commune" required minLength={2} maxLength={70} autoComplete="address-level2" />
                        </label>
                        <div className="grid grid-cols-2 gap-3">
                            <label className="block text-sm">Fecha preferida<Input name="date" required type="date" /></label>
                            <label className="block text-sm">Hora preferida<Input name="time" required type="time" /></label>
                        </div>
                        <label className="block text-sm">¿Qué trabajo necesitas?
                            <textarea className="mt-1 min-h-20 w-full rounded-lg border border-default bg-surface px-3 py-2" name="description" required minLength={12} maxLength={1200} placeholder="Describe el trabajo, sin incluir tu dirección exacta ni datos sensibles." />
                        </label>
                        <label className="block text-sm">Teléfono con código de país
                            <Input name="phone" required type="tel" maxLength={22} placeholder="+56 9 1234 5678" autoComplete="tel" />
                        </label>
                        <label className="flex items-start gap-2 text-sm cc-text-secondary">
                            <input type="checkbox" name="share" required className="mt-1" />
                            Autorizo mostrar mi teléfono solo a este técnico y solo si acepto su cotización, para coordinar la visita.
                        </label>
                        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                        <Button variant="primary" style={{ background: "var(--cc-copper)", color: "#fff" }} type="submit" disabled={busy}>{busy ? "Enviando…" : "Enviar solicitud"}</Button>
                    </form>
                </DialogContent>
            </Dialog>
        </section>
    );
}
