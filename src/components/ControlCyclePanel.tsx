import type { CycleProps } from '@/lib/types';

const money = (n: number) =>
  n.toLocaleString('es-CL', { style: 'currency', currency: 'CLP' });
const labels = {
  active: 'En seguimiento',
  dismissed: 'Descartado',
  closed: 'Cerrado',
};
export function ControlCyclePanel({ data, previous, date }: CycleProps) {
  const { quality: q, memory, paths, horizon, trend, error } = data;
  const last = horizon.at(-1);
  const s = q.score;
  return (
    <section
      aria-label="Seguimiento de CoCo"
      className="my-5 grid gap-4 rounded-2xl border p-4 text-sm leading-relaxed"
    >
      <header>
        <h3 className="text-lg font-semibold">Seguimiento de CoCo</h3>
        <p>Solo control interno del demo. Tú decides cada cierre.</p>
      </header>
      <div>
        <h4 className="font-semibold">Próximos pasos · {paths.length}</h4>
        {!paths.length && <p>Sin seguimientos activos.</p>}
        {paths.map((p) => (
          <article key={p.id} className="mt-2 rounded-xl bg-black/5 p-3">
            <p className="break-words">{p.detail}</p>
            <strong>{p.next}</strong> · {p.due ? 'Plazo ' + p.due : 'Sin plazo'}
            {p.draft && (
              <p>
                Tres PDF coinciden con {p.draft.offer.reference} por{' '}
                {money(p.draft.amount)}. Comprueba los originales y la
                autorización.
              </p>
            )}
            <a
              className="flex min-h-11 w-fit items-center underline"
              href={'#caso-' + p.id}
              onClick={() => {
                const target = document.getElementById('caso-' + p.id);
                if (target instanceof HTMLDetailsElement) {
                  target.open = true;
                  target.querySelector('summary')?.focus();
                }
              }}
            >
              Revisar seguimiento
            </a>
          </article>
        ))}
      </div>
      <details>
        <summary className="min-h-11 cursor-pointer font-semibold">
          Resultados anteriores · {q.reviewed} casos · {q.reopened} reaperturas
        </summary>
        <p>
          {q.closed} cerrados · {q.discarded} descartados · {q.unconfirmed}{' '}
          cierres documentales por revisar
        </p>
        {memory.map((x) => (
          <div className="border-t py-2 break-words" key={x.id}>
            <p>{x.title}</p>
            <p>
              {labels[x.state]} · {x.steps} decisiones ·{' '}
              {new Date(x.date).toLocaleDateString('es-CL', {
                timeZone: 'America/Santiago',
              })}
            </p>
            {x.returns > 0 && (
              <p>
                Reaperturas · {x.returns}. Revisa el motivo en la memoria
                institucional antes de volver a cerrar.
              </p>
            )}
            {x.check && <p>{x.check}</p>}
          </div>
        ))}
      </details>
      <div>
        <h4 className="font-semibold">Flujo acumulado a tres meses</h4>
        {last ? (
          <>
            <p>
              Estimación en CLP sin caja inicial ni reservas. Los escenarios
              varían el impago en diez puntos porcentuales.
            </p>
            <div className="my-2 grid gap-2 lg:grid-cols-3">
              {horizon.map((m) => (
                <div className="rounded-lg border p-3" key={m.month}>
                  <strong>{m.month}</strong>
                  <p>Base {money(m.base)}</p>
                  <p>Mejor cobranza {money(m.better)}</p>
                  <p>Estrés {money(m.stress)}</p>
                </div>
              ))}
            </div>
            <p>
              {last.base < 0
                ? last.better < 0
                  ? 'Aun con mejor cobranza faltan ' +
                    money(-last.better) +
                    '. Revisa caja y egresos postergables antes de comprometer fondos.'
                  : 'Prioriza la revisión de convenios para cubrir la brecha de ' +
                    money(-last.base) +
                    '.'
                : last.stress < 0
                  ? 'Revisa la liquidez ante el escenario de estrés.'
                  : 'El escenario base cubre los egresos estimados.'}
            </p>
            <p className="cc-text-secondary">
              {error === null
                ? 'Confianza baja. Se usan promedios hasta tener cuatro meses consecutivos con desglose.'
                : 'Variación mensual aplicada a los egresos ' +
                  money(trend) +
                  ' · error absoluto medio retrospectivo de egresos ' +
                  money(error) +
                  '.'}
            </p>
          </>
        ) : (
          <p>Se necesitan dos períodos vencidos con facturación y egresos.</p>
        )}
      </div>
      <div>
        <h4 className="font-semibold">Calidad de la revisión</h4>
        <p>
          {q.verified} de {q.expenses} totales comprobados · {q.flags} alertas
          documentales para {q.gaps} egresos sin comprobar.
        </p>
        <p>
          {q.missingActions} acuerdos sin acción o responsable · {q.overdue}{' '}
          plazos vencidos · {q.ready} cierres preparados.
        </p>
        {s ? (
          <p>
            Contraste de alertas de respaldo con los egresos · {s.hits}{' '}
            aciertos, {s.missed} omisiones y {s.extra} alertas sin
            correspondencia.{' '}
            {s.hits + s.extra
              ? 'Precisión ' +
                Math.round((100 * s.hits) / (s.hits + s.extra)) +
                ' %.'
              : 'Sin alertas para estimar precisión.'}
          </p>
        ) : (
          <p>
            El contraste por egreso comienza con la próxima revisión. La
            cobertura documental no mide la precisión de la IA.
          </p>
        )}
        {previous && date && (
          <p>
            Último control automático · {date} · {previous.verified} de{' '}
            {previous.expenses} comprobados y {previous.missingActions} acuerdos
            incompletos.
          </p>
        )}
      </div>
    </section>
  );
}
