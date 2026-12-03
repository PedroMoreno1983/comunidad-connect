"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PersonalTechnicianService } from "@/lib/api";
import type { PersonalTechnicianInbox, PersonalTechnicianJob } from "@/lib/types";

const currency = (value: number) => new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" }).format(value);
const labels = { requested: "Por cotizar", quoted: "Esperando aceptación", hired: "Contratado", declined: "Declinada", cancelled: "Cancelada" };

export function PersonalTechnicianInboxClient({ token }: { token: string }) {
    const [data, setData] = useState<PersonalTechnicianInbox | null>(null);
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [quoting, setQuoting] = useState<string | null>(null);
    const load = useCallback(async () => {
        try {
            setError("");
            setData(await PersonalTechnicianService.inbox(token));
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No pudimos cargar las solicitudes personales.");
        }
    }, [token]);
    useEffect(() => { void load(); }, [load]);

    async function mutate(write: () => Promise<unknown>, message: string) {
        if (busy) return;
        setBusy(true);
        setNotice("");
        setError("");
        try {
            await write();
            setQuoting(null);
            setNotice(message);
            await load();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No se pudo guardar.");
        } finally {
            setBusy(false);
        }
    }

    function quote(event: React.FormEvent<HTMLFormElement>, job: PersonalTechnicianJob) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void mutate(() => PersonalTechnicianService.quote(token, job.id, {
            amountClp: Number(form.get("amount")),
            details: String(form.get("details") ?? ""),
            date: String(form.get("date") ?? ""),
            time: String(form.get("time") ?? ""),
        }), "Cotización publicada. La persona puede revisarla y decidir si te contrata.");
    }

    return (
        <section className="space-y-3 rounded-2xl border border-default bg-surface p-5" aria-labelledby="tech-personal-inbox">
            <h2 id="tech-personal-inbox" className="text-lg font-semibold cc-text-primary">Solicitudes de hogares</h2>
            <p className="text-sm cc-text-secondary">Atiende trabajos de personas sin condominio. Propón el alcance, el total y un horario; la contratación se confirma solo cuando la persona acepta.</p>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            {notice && <p role="status" className="text-sm cc-text-secondary">{notice}</p>}
            {!data ? (!error && <p role="status">Cargando…</p>) : (
                <>
                    {!data.verified && (
                        <p className="rounded-xl border border-default p-3 text-sm cc-text-secondary">
                            <strong>Falta verificar tu perfil.</strong> Aprobar documentos y verificar el perfil son pasos distintos. Cuando Convive verifique tu perfil, vuelve a esta sección y activa las solicitudes. No necesitas crear otra cuenta.
                        </p>
                    )}
                    {data.verified && data.optedIn && <p className="text-sm font-semibold cc-text-primary">Activo para cuentas personales. Las personas ya pueden pedirte una cotización.</p>}
                    {data.verified && !data.optedIn && <p className="text-sm font-semibold cc-text-primary">Tu perfil está verificado. Activa esta opción si quieres que las personas puedan pedirte cotizaciones.</p>}
                    {data.optedIn ? (
                        <Button variant="outline" disabled={busy} onClick={() => void mutate(() => PersonalTechnicianService.enroll(token, false), "Dejaste de recibir solicitudes nuevas. Las anteriores siguen visibles.")}>
                            Dejar de recibir solicitudes personales
                        </Button>
                    ) : data.verified ? (
                        <Button variant="primary" style={{ background: "var(--cc-copper)", color: "#fff" }} disabled={busy} onClick={() => void mutate(() => PersonalTechnicianService.enroll(token, true), "Activaste las solicitudes personales en la Red Convive.")}>
                            Acepto recibir solicitudes personales
                        </Button>
                    ) : null}
                    <Button className="ml-2" variant="outline" disabled={busy} onClick={() => void load()}>Actualizar</Button>
                    {data.jobs.length === 0 && <p className="text-sm cc-text-secondary">Todavía no hay solicitudes personales.</p>}
                    {data.jobs.map(job => (
                        <article key={job.id} className="space-y-2 rounded-xl border border-default p-3">
                            <h3 className="font-semibold">{labels[job.status]} · {job.commune}</h3>
                            <p className="text-sm cc-text-secondary">Horario preferido: {job.preferredDate} · {job.preferredTime}</p>
                            <p className="whitespace-pre-wrap text-sm">{job.description}</p>
                            {job.quoteAmountClp !== null && <p className="text-sm">{currency(job.quoteAmountClp)} · {job.quoteDate} · {job.quoteTime}</p>}
                            {job.requesterPhone && <p className="text-sm">Teléfono para coordinar: <a className="underline" href={"tel:" + job.requesterPhone}>{job.requesterPhone}</a></p>}
                            {job.status === "requested" && quoting === job.id ? (
                                <form onSubmit={event => quote(event, job)} className="space-y-2">
                                    <label className="block text-sm">Total final en pesos (CLP)<Input type="number" inputMode="numeric" name="amount" min={1} max={10000000} step={1} required /></label>
                                    <label className="block text-sm">Qué incluye la cotización
                                        <textarea className="mt-1 min-h-16 w-full rounded-lg border border-default bg-surface px-3 py-2" name="details" required minLength={5} maxLength={1000} />
                                    </label>
                                    <div className="grid grid-cols-2 gap-2">
                                        <label className="block text-sm">Fecha propuesta<Input type="date" name="date" required defaultValue={job.preferredDate} /></label>
                                        <label className="block text-sm">Hora propuesta<Input type="time" name="time" required defaultValue={job.preferredTime} /></label>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        <Button type="submit" variant="primary" style={{ background: "var(--cc-copper)", color: "#fff" }} disabled={busy}>Enviar cotización</Button>
                                        <Button type="button" variant="outline" disabled={busy} onClick={() => setQuoting(null)}>Volver</Button>
                                    </div>
                                </form>
                            ) : job.status === "requested" && (
                                <div className="flex flex-wrap gap-2">
                                    <Button variant="primary" style={{ background: "var(--cc-copper)", color: "#fff" }} disabled={busy || !data.verified} onClick={() => setQuoting(job.id)}>Cotizar trabajo</Button>
                                    <Button variant="outline" disabled={busy} onClick={() => void mutate(() => PersonalTechnicianService.decline(token, job.id), "Solicitud declinada.")}>Declinar</Button>
                                </div>
                            )}
                        </article>
                    ))}
                </>
            )}
        </section>
    );
}
