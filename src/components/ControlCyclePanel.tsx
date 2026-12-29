import type { CycleProps } from '@/lib/types';

const money = (n: number) =>
  n.toLocaleString('es-CL', { style: 'currency', currency: 'CLP' });
const labels = {
  active: 'En seguimiento',
  dismissed: 'Descartado',
  closed: 'Cerrado',
};
export function ControlCyclePanel({
  data,
  previous,
  date,
  selection,
}: CycleProps) {
  const { quality: q, memory, paths, horizon, trend, error } = data;
  const last = horizon.at(-1);
  const quarter = selection?.points[2]?.quarter;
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
          Resultados anteriores · Casos {q.reviewed} · Reaperturas {q.reopened}
        </summary>
        <p>
          Cerrados {q.closed} · Descartados {q.discarded} · Cierres documentales
          por revisar {q.unconfirmed}
        </p>
        {memory.map((x) => (
          <div className="border-t py-2 break-words" key={x.id}>
            <p>{x.title}</p>
            <p>
              {labels[x.state]} · Decisiones {x.steps} ·{' '}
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
              {horizon.map((m, i) => (
                <div className="rounded-lg border p-3" key={m.month}>
                  <strong>{m.month}</strong>
                  {selection && (
                    <p className="font-medium">{selection.points[i].model}</p>
                  )}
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
            {quarter && (
              <aside className="my-3 rounded-lg border p-3">
                <h5 className="font-semibold">
                  Riesgo de cobranza a tres meses
                </h5>
                <p>
                  Si se pierde el mes de mayor recaudación prevista, el flujo
                  acumulado sería {money(quarter.missedCycle)}. Es una
                  simulación adicional al escenario base.
                </p>
                {quarter.worstError !== null && (
                  <p>
                    Mayor error absoluto en la comparación trimestral{' '}
                    {money(quarter.worstError)}.
                  </p>
                )}
                {quarter.debtMonths < 2 && (
                  <p>
                    Poca evidencia de morosidad. Hay menos de dos meses con
                    deuda en la muestra. Un impago repentino puede quedar fuera
                    del escenario base.
                  </p>
                )}
                {quarter.robust && (
                  <p>
                    Se usa la mediana tras dos meses de recuperación porque el
                    desvío fue aislado y la mediana no aumentó el error
                    histórico.
                  </p>
                )}
              </aside>
            )}
            {selection ? (
              <details className="mt-2">
                <summary className="cursor-pointer font-medium">
                  Selección automática · {selection.months} meses de historial
                </summary>
                <p>
                  Se compara el error absoluto medio del flujo acumulado con el
                  promedio simple de hasta seis meses. Menor es mejor.
                </p>
                {selection.points.map((p) => (
                  <p key={p.month}>
                    {p.month} · {p.folds} comparaciones ·{' '}
                    {p.mae === null || p.reference === null
                      ? 'Sin validación suficiente'
                      : 'Modelo ' +
                        money(p.mae) +
                        ' · Promedio simple ' +
                        money(p.reference)}
                  </p>
                ))}
                <p>
                  {!selection.contiguous
                    ? 'Historial discontinuo o desactualizado. Se usa el promedio simple.'
                    : 'En la selección habitual se exigen tres comparaciones, dos victorias y más de 5 % de reducción del error.'}{' '}
                  Los saldos históricos reflejan los pagos registrados hasta
                  hoy. El error de selección no garantiza resultados futuros.
                </p>
              </details>
            ) : (
              <p className="cc-text-secondary">
                {error === null
                  ? 'Confianza baja. Se usan promedios hasta tener cuatro meses consecutivos con desglose.'
                  : 'Variación mensual aplicada a los egresos ' +
                    money(trend) +
                    ' · error absoluto medio retrospectivo de egresos ' +
                    money(error) +
                    '.'}
              </p>
            )}
          </>
        ) : (
          <p>Se necesitan dos períodos vencidos con facturación y egresos.</p>
        )}
      </div>
      <div>
        <h4 className="font-semibold">Calidad de la revisión</h4>
        <p>
          Totales comprobados {q.verified} de {q.expenses} · Alertas
          documentales {q.flags} · Egresos sin comprobar {q.gaps}.
        </p>
        <p>
          Acuerdos sin acción o responsable {q.missingActions} · Plazos vencidos{' '}
          {q.overdue} · Cierres preparados {q.ready}.
        </p>
        {s ? (
          <p>
            Contraste de alertas de respaldo con los egresos · Aciertos {s.hits}{' '}
            · Omisiones {s.missed} · Alertas sin correspondencia {s.extra}.{' '}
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
            Último control automático · {date} · Totales comprobados{' '}
            {previous.verified} de {previous.expenses} · Acuerdos incompletos{' '}
            {previous.missingActions}.
          </p>
        )}
      </div>
    </section>
  );
}
