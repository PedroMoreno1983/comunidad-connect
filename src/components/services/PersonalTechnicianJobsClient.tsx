"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { PersonalTechnicianService } from "@/lib/api";
import type { PersonalTechnicianJob, PersonalTechnicianJobStatus } from "@/lib/types";

const labels: Record<PersonalTechnicianJobStatus, string> = {
    requested: "Esperando cotización", quoted: "Cotización recibida", hired: "Contratación confirmada",
    declined: "El técnico declinó", cancelled: "Solicitud cancelada",
};
const pesos = (amount: number) => new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" }).format(amount);
const dateLabel = (day: string) => new Date(day + "T12:00:00").toLocaleDateString("es-CL", { dateStyle: "medium" });

export function PersonalTechnicianJobsClient() {
    const [jobs, setJobs] = useState<PersonalTechnicianJob[] | null>(null);
    const [error, setError] = useState("");
    const [confirmId, setConfirmId] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const load = useCallback(async () => {
        try {
            setError("");
            setJobs((await PersonalTechnicianService.list()).jobs);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No pudimos cargar tus solicitudes.");
        }
    }, []);
    useEffect(() => { void load(); }, [load]);

    async function update(job: PersonalTechnicianJob, hire: boolean) {
        if (busy || (hire && job.quoteAmountClp === null)) return;
        const amount = job.quoteAmountClp ?? 0;
        setError("");
        setBusy(job.id);
        try {
            const result = hire
                ? await PersonalTechnicianService.hire(job.id, amount)
                : await PersonalTechnicianService.cancel(job.id);
            setJobs(previous => previous?.map(item => item.id === job.id ? result.job : item) ?? []);
            setConfirmId(null);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No se pudo actualizar.");
        } finally {
            setBusy(null);
        }
    }

    return (
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-8">
            <Link href="/services" className="text-sm font-semibold text-copper">Volver a Técnicos</Link>
            <h1 className="text-3xl font-semibold cc-text-primary">Mis solicitudes personales</h1>
            <p className="text-sm cc-text-secondary">Aquí llegan tus cotizaciones. Al aceptar una, el técnico puede ver tu teléfono para coordinar la visita. Convive no realiza el pago.</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>Actualizar solicitudes</Button>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            {!jobs && !error && <p role="status">Cargando solicitudes…</p>}
            {jobs?.length === 0 && <p className="rounded-xl border border-default p-4 cc-text-secondary">Aún no has pedido cotizaciones. Busca un técnico en el directorio de la Red Convive.</p>}
            {jobs?.map(job => (
                <article key={job.id} className="space-y-2 rounded-2xl border border-default bg-surface p-5">
                    <h2 className="text-lg font-semibold cc-text-primary">{job.providerName}</h2>
                    <p className="text-sm font-semibold text-copper">{labels[job.status]}</p>
                    <p className="text-sm cc-text-secondary">{job.commune} · {dateLabel(job.preferredDate)}, {job.preferredTime}</p>
                    <p className="whitespace-pre-wrap text-sm cc-text-primary">{job.description}</p>
                    {job.quoteAmountClp !== null && job.quoteDate && (
                        <div className="rounded-xl border border-default p-3 text-sm">
                            <p className="font-semibold">Total cotizado: {pesos(job.quoteAmountClp)}</p>
                            <p>Visita propuesta: {dateLabel(job.quoteDate)}, {job.quoteTime}</p>
                            <p className="whitespace-pre-wrap">{job.quoteDetails}</p>
                        </div>
                    )}
                    {job.status === "hired" && <p className="text-sm cc-text-secondary">Compartimos tu teléfono con este técnico. Coordinen la dirección exacta y el pago directamente.</p>}
                    <div className="flex flex-wrap items-center gap-2">
                        {job.status === "quoted" && confirmId !== job.id && <Button variant="primary" style={{ background: "var(--cc-copper)", color: "#fff" }} onClick={() => setConfirmId(job.id)}>Revisar contratación</Button>}
                        {(job.status === "requested" || job.status === "quoted") && confirmId !== job.id && (
                            <Button variant="outline" disabled={busy !== null} onClick={() => void update(job, false)}>Cancelar solicitud</Button>
                        )}
                    </div>
                    {job.status === "quoted" && confirmId === job.id && job.quoteAmountClp !== null && (
                        <div className="space-y-2 rounded-xl border border-default p-3">
                            <p className="text-sm">Confirmas el trabajo por {pesos(job.quoteAmountClp)} y el horario indicado. Tu teléfono se compartirá con este técnico. No se hará ningún cobro aquí.</p>
                            <div className="flex flex-wrap gap-2">
                                <Button variant="primary" style={{ background: "var(--cc-copper)", color: "#fff" }} disabled={busy !== null} onClick={() => void update(job, true)}>Confirmar contratación</Button>
                                <Button variant="outline" disabled={busy !== null} onClick={() => setConfirmId(null)}>Volver</Button>
                            </div>
                        </div>
                    )}
                </article>
            ))}
        </div>
    );
}
