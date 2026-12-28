'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { demoConsultations, demoSections } from '@/lib/commercialDemo';

const card = "rounded-2xl border border-[var(--cc-line)] bg-[var(--cc-paper)] p-5 space-y-3";
const action = "cursor-pointer font-semibold underline underline-offset-4";

function DemoChat() {
    const examples = [
        ["¿Por qué subió la cuota de noviembre?", "La cuota pasó de $174.000 a $196.850. Mantención aumentó $85.000 y electricidad $6.400. Las remuneraciones se mantuvieron. La diferencia total de $91.400 se distribuye entre cuatro unidades, con $22.850 más por unidad."],
        ["Prepara un recordatorio de pago cordial", "Hola, estamos revisando las transferencias de noviembre. Si ya realizó su pago, puede compartir el comprobante por nuestro canal privado. Si necesita conversar, estamos disponibles. Muchas gracias."],
        ["Resume la recaudación para el comité", "En noviembre ingresaron $696.000 por cuotas de octubre. Los gastos del mes sumaron $787.400. Antes de contactar a los vecinos, revisemos los abonos pendientes de identificar."],
    ];
    const [index, choose] = useState(0);
    return <div className="space-y-5">
        <h1 className="text-2xl font-semibold">CoCo · Conversaciones de ejemplo</h1>
        <div className="flex flex-wrap gap-3">{examples.map(([question], i) =>
            <button type="button" aria-pressed={index === i} className="rounded-xl border px-4 py-3 text-left aria-pressed:bg-[var(--cc-sage-tint)]" key={question} onClick={() => choose(i)}>{question}</button>)}</div>
        <p className="ml-auto w-fit rounded-2xl bg-[var(--cc-paper-warm)] p-4">{examples[index][0]}</p>
        <article className={card} aria-live="polite"><strong>CoCo · {index === 1 ? "Borrador sin enviar" : "Respuesta preparada"}</strong><p>{examples[index][1]}</p></article>
        <p className="text-sm cc-text-secondary">Simulación local. Ninguna consulta se envía a la IA o a los vecinos.</p>
    </div>;
}

function DemoCases({ path }: { path: string }) {
    switch (path) {
    case "/chat": return <DemoChat />;
    case "/votaciones": return <>
        <h1 className="text-2xl font-semibold">Consultas a la comunidad</h1>
        {demoConsultations.map(({title,date,results}) => {
            const total = results.reduce<number>((sum, [,n]) => sum+n, 0);
            return <article key={title} className={card}>
                <p className="text-xs font-semibold uppercase tracking-wide">Cerrada · {date} · {total} votos</p>
                <h2 className="text-lg font-semibold">{title}</h2>
                {results.map(([label,n]) => <div key={label}>
                    <div className="flex justify-between gap-2"><span>{label}</span><span>{n} {n === 1 ? 'voto' : 'votos'} · {Math.round(100*n/total)}%</span></div>
                    <progress className="w-full accent-teal-700" aria-label={label} max={total} value={n} />
                </div>)}
            </article>;
        })}
    </>;
    case "/admin/asambleas": return <>
        <h1 className="text-2xl font-semibold">Asamblea ordinaria · 19 de diciembre de 2026</h1>
        <article className={card}><strong>Finalizada · Sala común · 18:30 a 19:15</strong>
            <p>Participaron tres de las cuatro unidades del ejemplo. La tabla incluyó la rendición de noviembre y la iluminación del acceso peatonal.</p>
            <details><summary className={action}>Ver acta de ejemplo</summary>
                <div className="mt-4 space-y-3">
                    <h2 className="text-lg font-semibold">Acta 04/2026 · Sin validez oficial</h2>
                    <p>Presidió Camila Lagos y tomó acta Nicolás Reyes. Se revisaron ingresos por $696.000 y gastos por $787.400. El comité solicitó identificar los pagos antes de enviar recordatorios.</p>
                    <p>Tras revisar la consulta vecinal, los tres asistentes acordaron solicitar dos presupuestos para renovar las luminarias del acceso. La administración presentará la comparación el 8 de enero de 2027. No se autorizó gasto alguno.</p>
                    <Link className={action} href="/admin/mantenimiento">Ver seguimiento de luminarias</Link>
                </div>
            </details>
        </article>
        <article className={card}><strong>Asamblea extraordinaria · 14 de noviembre de 2026</strong>
            <details><summary className={action}>Consultar acta de jardinería</summary><p className="mt-3">Acta 03/2026 · Sin validez oficial. Se acordó consultar las prioridades del jardín y revisar el consumo de agua antes de cotizar. Responsable del seguimiento: comité de administración.</p></details>
        </article>
    </>;
    case "/admin/mantenimiento": return <>
        <h1 className="text-2xl font-semibold">Plan de mantención</h1>
        <article className={card}><strong>Iluminación del acceso · En evaluación</strong><p>Acuerdo del 19 de diciembre. Comparar el reemplazo de seis luminarias LED antes del 8 de enero de 2027.</p>
        <details><summary className={action}>Comparar cotizaciones</summary><p>Luz del Patio · $168.000 · 12 meses de garantía</p><p>Faro Sur · $183.000 · 24 meses de garantía</p><p>Ambas incluyen instalación. Decisión pendiente del comité.</p></details></article>
        <article className={card}><strong>Bomba de agua · Revisión preventiva</strong><p>Se revisaron sellos y presión el 12 de noviembre. Próximo control previsto para febrero de 2027.</p></article>
    </>;
    case "/admin/finanzas/convenios": return <>
        <h1 className="text-2xl font-semibold">Convenios de pago</h1>
        <article className={card}><strong>A-101 · Propuesta para revisión</strong><p>Saldo de noviembre de 2026 · $196.850</p>
        <details><summary className={action}>Revisar dos cuotas</summary><p>Al momento de la firma · $98.425</p><p>Un mes después · $98.425</p><p>No hay firma, cargo adicional ni cambio en la cartola.</p></details></article>
    </>;
    default: return null;
    }
}

export function CommercialDemo({ path, children }: { path: string; children: ReactNode }) {
    const [operating, setOperating] = useState(false);
    const example = demoSections.slice(2).some(([href]) => href === path);
    if (!demoSections.some(([href]) => href === path) && path !== "/admin") return children;
    return <>
        <aside className="mx-auto my-4 max-w-5xl space-y-3 rounded-2xl bg-[var(--cc-paper-warm)] p-4 text-sm cc-text-primary">
            <div className="flex flex-wrap justify-between gap-2">
                <strong>{operating ? "Vista operativa · Acciones habilitadas" : example ? "Demostración comercial · Ejemplos ficticios de solo lectura" : "Condominio demo · Datos de práctica del sistema"}</strong>
                {example && <button type="button" className={action} onClick={() => setOperating(!operating)}>{operating ? "Volver a la demostración" : "Abrir vista operativa"}</button>}
            </div>
            <nav aria-label="Demostración" className="flex flex-wrap gap-3">{demoSections.map(([href,label]) =>
                <Link key={href} href={href} aria-current={href === path ? "page" : undefined} className="hover:underline aria-[current=page]:font-bold aria-[current=page]:underline">{label}</Link>)}</nav>
        </aside>
        {example && !operating ? <div className="mx-auto max-w-5xl space-y-5 p-4 pb-16 leading-7 cc-text-primary"><DemoCases path={path} /></div> : children}
    </>;
}
