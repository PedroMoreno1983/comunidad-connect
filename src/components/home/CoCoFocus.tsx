'use client';
import { CoCoMark } from "@/components/CoCo/CoCoMark";
import Link from 'next/link';
import { ArrowRight, ClipboardCheck } from 'lucide-react';
import type { CoCoFocusProps } from '@/lib/home/types';

export function CoCoFocus({ role, items, status, retry }: CoCoFocusProps) {
  const admin = role === 'admin';
  const examples = admin
    ? ['¿Qué gastos cambiaron este mes?', '¿Qué acuerdos siguen pendientes?']
    : ['¿Qué incluye mi gasto común?', '¿Cómo reservo un espacio?'];
  return (
    <section className="cc-focus" aria-labelledby="coco-start">
      <div className="cc-focus-intro">
        <h2 id="coco-start">
          <CoCoMark size={25} /> CoCo prepara. <em>Tú decides.</em>
        </h2>
        <p>
          {admin
            ? 'Consulta los datos de tu comunidad. Revisa cada propuesta antes de aprobarla.'
            : 'Pregunta sobre tu cuenta y tus reservas. Tú confirmas cada cambio.'}
        </p>
        <div className="cc-focus-actions">
          <Link href="/chat">
            Preguntar a CoCo <ArrowRight size={16} aria-hidden />
          </Link>
          {admin && (
            <Link href="/agent-center#propuestas">
              <ClipboardCheck size={16} aria-hidden />
              Revisar propuestas
            </Link>
          )}
        </div>
        <details>
          <summary>
            Ejemplos para {admin ? 'administración' : 'residentes'}
          </summary>
          <p>Elige una pregunta para editarla antes de enviar.</p>
          {examples.map((message) => (
            <button
              key={message}
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('coco:compose', {
                    detail: { message, example: true },
                  }),
                )
              }
            >
              {message}
            </button>
          ))}
        </details>
      </div>
      <div className="cc-priorities" aria-busy={status === 'loading'}>
        <h3>Prioridades de hoy</h3>
        {status === 'loading' ? (
          <p role="status">Consultando los datos de tu comunidad…</p>
        ) : status === 'error' ? (
          <div role="alert">
            <p>No pudimos comprobar tus prioridades.</p>
            <button type="button" onClick={retry}>
              Volver a intentar
            </button>
          </div>
        ) : !items.length ? (
          <p role="status">No hay pendientes en el resumen de hoy.</p>
        ) : (
          <ul>
            {items.map((item) => (
              <li key={item.action}>
                <Link href={item.href}>
                  <span>
                    {item.title}
                    {item.day && (
                      <time dateTime={item.day}>
                        {item.day.split('-').reverse().join('/')}
                      </time>
                    )}
                  </span>
                  <strong>
                    {item.action} <ArrowRight size={14} aria-hidden />
                  </strong>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
