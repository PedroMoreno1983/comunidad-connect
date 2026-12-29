'use client';
import { useEffect, useState } from 'react';
import type { ControlBoard } from '@/lib/types';
import {describeCollection} from '@/lib/coco/collectionSignal';
import { ControlCyclePanel } from './ControlCyclePanel';
import { monitor, comparable } from '@/lib/coco/controlProgress';

const path = '/api/agent-center/control';
const labels = {
  active: 'En seguimiento',
  closed: 'Cerrado',
  dismissed: 'Descartado',
};
const button =
  'rounded-lg border px-3 py-2 text-sm disabled:opacity-50 hover:bg-black/5';
const dateTime = (s: string) =>
  new Date(s).toLocaleString('es-CL', { timeZone: 'America/Santiago' });
export default function ControlPanel() {
  const [b, set] = useState<ControlBoard | null | undefined>();
  const [busy, loading] = useState(false);
  const [error, fail] = useState('');
  const [filter, search] = useState('');
  async function load(payload?: Record<string, unknown> | FormData) {
    loading(true);
    fail('');
    try {
      const r = await fetch(
        path,
        payload instanceof FormData
          ? { method: 'POST', body: payload }
          : payload
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              }
            : { cache: 'no-store' },
      );
      if (r.status === 204 || r.status === 403) {
        set(undefined);
        return;
      }
      if (r.status === 422)
        throw Error(
          'Revisa el formato, los campos obligatorios y las referencias. Cada documento debe tener una referencia única.',
        );
      if (r.status === 409)
        throw Error(
          'No se registró la decisión. Verifica vigencia, plazo, monto instalado y coincidencia de los tres PDF. Una factura ya usada no admite un segundo cierre.',
        );
      if (!r.ok)
        throw Error(
          r.status === 409
            ? 'Revisa el plazo o actualiza la vista. Puede haber otra decisión registrada.'
            : 'No se completó la lectura. Reintenta antes de decidir.',
        );
      set((await r.json()).board);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Error de conexión');
    } finally {
      loading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  if (b === undefined && !error) return null;
  const items =
    b?.report.items
      .map((i) => {
        const e = b.history.find((h) => h.item === i.id);
        const limit = e?.deadline ?? i.deadline;
        return { i, e, limit, open: !e || e.state === 'active' };
      })
      .sort(
        (a, z) =>
          Number(z.open) - Number(a.open) ||
          (a.limit || '9999').localeCompare(z.limit || '9999'),
      ) ?? [];
  const pending = items.filter((x) => x.open);
  const extra = b?.report.extra;
  const a = b?.assurance,
    f = a?.forecast;
  const money = (x: number) =>
    x.toLocaleString('es-CL', { style: 'currency', currency: 'CLP' });
  const checks = b && monitor(b);
  function intake(id?: string) {
    return (
      <details className="my-3 rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer">
          {id
            ? 'Registrar cotización recibida'
            : 'Registrar condiciones de contrato'}
        </summary>
        <form
          key={id ? b?.offers?.length : b?.checked_at}
          className="mt-2 grid gap-2 sm:grid-cols-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            void load({
              ...Object.fromEntries(new FormData(ev.currentTarget)),
              id,
              action: id ? 'offer' : 'contract',
            });
          }}
        >
          {[
            ['provider', 'Proveedor', 'text'],
            ['reference', 'Referencia documental', 'text'],
            ...(id
              ? [
                  ['price', 'Precio base CLP', 'number'],
                  ['installation', 'Instalación CLP', 'number'],
                  ['warranty', 'Garantía en meses', 'number'],
                  ['expires', 'Vigencia hasta', 'date'],
                ]
              : [
                  ['concept', 'Concepto exacto del egreso', 'text'],
                  ['monthly_limit', 'Tope mensual CLP', 'number'],
                  ['starts', 'Inicio', 'date'],
                  ['ends', 'Vencimiento', 'date'],
                ]),
          ].map(([name, label, type]) => (
            <label key={name}>
              {label}
              <input
                className={button + ' block w-full'}
                required
                name={name}
                type={type}
                min={type === 'number' ? 0 : undefined}
              />
            </label>
          ))}
          <button disabled={busy} className={button}>
            Guardar en control interno
          </button>
        </form>
      </details>
    );
  }
  const past = pending.filter(
    (x) => x.e?.state === 'active' && x.limit && x.limit < b!.today,
  );
  return (
    <section
      className="mt-6 rounded-2xl border p-5 cc-text-primary"
      style={{ background: 'var(--cc-paper)', borderColor: 'var(--cc-line)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Centro de control de CoCo</h2>
        <button
          className={button}
          disabled={busy}
          onClick={() => load({ action: 'scan' })}
        >
          {busy ? 'Revisando…' : 'Revisar ahora'}
        </button>
      </div>
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="underline" onClick={() => load()}>
            Actualizar vista
          </button>
        </p>
      )}
      {b === null && <p>Inicia la primera revisión de egresos y actas.</p>}
      {b && (
        <>
          <p className="mt-2 text-xs cc-text-secondary">
            Última revisión {dateTime(b.checked_at)} · Chile · Desde{' '}
            {b.report.from} · Sin envíos ni cobros
          </p>
          {b.day !== b.today && (
            <p>Actualiza la revisión antes de registrar decisiones.</p>
          )}
          <div className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              [
                pending.filter((x) => x.i.kind === 'finance').length,
                'Alertas abiertas',
              ],
              [
                pending.filter((x) => x.i.kind === 'agreement').length,
                'Acuerdos por revisar',
              ],
              [past.length, 'Plazos vencidos'],
              [b.history.length, 'Decisiones'],
            ].map(([n, t]) => (
              <div key={t} className="rounded-xl bg-black/5 p-3">
                <strong className="block text-2xl">{n}</strong>
                <span className="text-xs">{t}</span>
              </div>
            ))}
          </div>
          <p className="text-sm">
            Egresos por ${b.report.total.toLocaleString('es-CL')} ·{' '}
            {b.report.verified} de {b.report.expenses} con total comprobado en
            PDF · {b.report.minutes} actas
          </p>
          <p className="my-3 text-xs cc-text-secondary">
            Se revisan respaldos, duplicados y alzas mensuales desde 20%. Los
            acuerdos detectados son sugerencias. El seguimiento interno no
            autoriza gastos. La administración queda a cargo de cada
            seguimiento.
          </p>
          {a?.cycle && extra?.collection && (
            <section aria-label="Señales de recaudación" className="my-4 rounded-xl border p-4 text-sm leading-relaxed">
              <h3 className="font-semibold">Señales antes del vencimiento</h3>
              <p className="whitespace-pre-line">{b.day===b.today?describeCollection(extra.collection):'Actualiza el informe para revisar los cobros vigentes.'}</p>
              <details className="mt-2">
                <summary className="cursor-pointer font-medium">Cómo se evalúa</summary>
                {extra.collection && 'assessment' in extra.collection && extra.collection.assessment ? (
                  <>
                    <p>Se comparan entre 3 y 6 períodos con igual número de cargos, a la misma hora de Chile y a los mismos días del vencimiento. El margen de tolerancia aumenta si el ritmo habitual varía mucho.</p>
                    <p>Una brecha desde 15 puntos puede activar el nivel medio si persiste o si en la víspera o al vencer queda más del 40 % sin cubrir. CoCo también revisa abonos parciales y saldos pequeños. Si una unidad lleva al menos dos días de retraso frente a su patrón de tres o más períodos, la señal se muestra sin identificarla.</p>
                    <p>Sin pagos registrados, CoCo puede anticipar la alerta hasta tres días si el desfase persiste y la cobertura histórica al mismo corte alcanzaba al menos 95 % de mediana y 80 % en cada período. En otros casos puede mantener la observación hasta la víspera o el vencimiento si empiezan a entrar pagos completos.</p>
                    <p>El nivel alto requiere una brecha de al menos 35 puntos, otra señal y ninguna conciliación pendiente. Los comprobantes pendientes no se suman a la recaudación. Los niveles indican prioridad de revisión, sin estimar probabilidades individuales.</p>
                  </>
                ) : <p>Informe anterior. Actualiza la revisión para ver el riesgo y la conciliación por separado.</p>}
              </details>
            </section>
          )}
          {a?.cycle && <ControlCyclePanel data={a.cycle} selection={a.forecast?.selection} previous={b.run?.checks.quality} date={b.run && dateTime(b.run.finished)} />}
          {extra && checks && (
            <div className="my-4 rounded-xl border p-4 text-sm">
              <h3 className="font-semibold">Supervisión diaria</h3>
              <p>
                {b.run
                  ? 'Última ejecución automática · ' +
                    dateTime(b.run.finished) +
                    ' · ' +
                    b.run.origin
                  : 'Primera ejecución automática pendiente'}
              </p>
              <p>
                {extra.contracts} contratos · {extra.bank} movimientos bancarios
                · {extra.sample} simulados · {extra.matched} coincidencias con
                pagos
              </p>
              <p>
                {extra.semantic
                  ? 'Actas revisadas con IA y reglas'
                  : 'Actas revisadas por reglas'}{' '}
                · {checks.dueSoon} plazos en 7 días · {checks.expired} ofertas
                vencidas · {checks.ready} comparativas listas para comité
              </p>
              {a && (
                <div className="my-4 grid gap-3">
                  <h3 className="font-semibold">
                    Cartera autorizada · {a.portfolio.length}
                  </h3>
                  {a.portfolio.map((s, index) => (
                    <article className="rounded-xl border p-3" key={index}>
                      <strong>{s.name}</strong> · {s.day}{' '}
                      {s.pending ? '· Actualización pendiente' : ''}
                      <p>
                        {s.issues} alertas · {s.overdue} vencimientos atrasados
                        · Flujo estimado{' '}
                        {s.gap === null ? 'sin datos' : money(s.gap)}
                      </p>
                    </article>
                  ))}
                  <div className="rounded-xl bg-black/5 p-3">
                    <h3 className="font-semibold">
                      Próximo ciclo de gastos comunes
                    </h3>
                    {f ? (
                      <>
                        <p>
                          {f.selection ? 'Referencia de deuda de' : 'Base de'} {f.months} períodos · {f.period} ·{' '}
                          {f.months < 4
                            ? 'Confianza baja'
                            : 'Estimación orientativa'}
                        </p>
                        <p>
                          Facturación mensual {money(f.bill)} · egresos{' '}
                          {money(f.cost)} · deuda vencida de la muestra{' '}
                          {money(f.arrears)}
                        </p>
                        <div className="my-2 grid gap-2 md:grid-cols-3">
                          {f.scenarios.map((x) => (
                            <article
                              key={x.name}
                              className="rounded-lg border p-2"
                            >
                              <strong>{x.name}</strong>
                              <p>{x.percent}% de impago</p>
                              <p>{money(x.unpaid)} pendientes</p>
                              <p className="font-semibold">
                                {x.net < 0 ? 'Déficit' : 'Excedente'}{' '}
                                {money(Math.abs(x.net))}
                              </p>
                            </article>
                          ))}
                        </div>
                        <p className="text-xs">
                          {f.selection ? 'Estimación por modelo · '+f.selection.points[0].model+'.' : 'Promedios de hasta seis períodos vencidos con egresos.'}{' '}
                          Impago según saldos actuales, con variaciones de diez
                          puntos. Excluye caja inicial y reservas.
                        </p>
                      </>
                    ) : (
                      <p>
                        Se requieren dos períodos completos. Actualiza la
                        revisión para calcular.
                      </p>
                    )}
                  </div>
                  <details className="rounded-lg border p-3">
                    <summary className="cursor-pointer font-semibold">
                      Verificación documental · {a.documents.length} PDF
                    </summary>
                    {a.contracts.map((x) => (
                      <p key={x}>{x}</p>
                    ))}
                    {a.documents.map((x) => (
                      <p key={x}>{x}</p>
                    ))}
                    <p className="mt-2">
                      Adjunta hasta cuatro PDF de texto, una página y 900 KB por
                      archivo. Se guardan campos extraídos y huellas. No se
                      autentican firmas. Usa este formato con importes enteros
                      en CLP.
                    </p>
                    <p className="my-2 break-words font-mono text-xs">
                      TIPO: CONTRATO; REFERENCIA: …; PROVEEDOR: …; CONCEPTO: …;
                      INICIO: AAAA-MM-DD; FIN: AAAA-MM-DD; TOPE: …;
                    </p>
                    <p className="break-words font-mono text-xs">
                      TIPO: FACTURA; REFERENCIA: …; PROVEEDOR: …; OFERTA: …;
                      TOTAL: …; ESTADO: EMITIDA;
                    </p>
                    <p>
                      El cierre requiere también APROBACION con estado APROBADA
                      y RECEPCION con estado CONFORME en archivos separados.
                    </p>
                    <form
                      className="mt-2 grid gap-2"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        void load(new FormData(ev.currentTarget));
                      }}
                    >
                      <input
                        aria-label="Respaldos PDF"
                        name="files"
                        required
                        type="file"
                        multiple
                        accept="application/pdf"
                      />
                      <button disabled={busy} className={button}>
                        Verificar documentos
                      </button>
                    </form>
                  </details>
                  <details>
                    <summary className="cursor-pointer">
                      Intentos de revisión · {a.attempts.length} recientes
                    </summary>
                    {a.attempts.map((x, k) => (
                      <p key={k}>
                        {dateTime(x.started)} · {x.origin} · intento {x.step} ·{' '}
                        {
                          (
                            {
                              running: 'En curso',
                              failed: 'Fallido',
                              blocked: 'Duplicado bloqueado',
                              completed: 'Completado',
                              timeout: 'Sin finalizar',
                              retrying: 'Reintento solicitado',
                            } as Record<string, string>
                          )[x.outcome]
                        }
                      </p>
                    ))}
                  </details>
                </div>
              )}
              {intake()}
              <details>
                <summary className="cursor-pointer font-semibold">
                  Historial de proveedores · {extra.suppliers.length}
                </summary>
                {extra.suppliers.map((s) => (
                  <article key={s.name} className="border-t py-2">
                    <strong>
                      {s.name} · egresos del período $
                      {s.total.toLocaleString('es-CL')}
                    </strong>
                    {[...s.expenses, ...s.contracts, ...s.offers].map(
                      (x, k) => (
                        <p key={k}>{x}</p>
                      ),
                    )}
                  </article>
                ))}
              </details>
            </div>
          )}
          {items.map(({ i, e, limit, open }) => {
            const tip = extra?.insights[i.id];
            const options = comparable(b.offers || [], i.id, b.today);
            const draft = a?.cycle?.paths.find(p => p.id === i.id)?.draft;
            const need = tip?.count || 0;
            const canClose =
              !i.title.startsWith('Fuente modificada') &&
              options.length >= need;
            return (
              <details key={i.id} id={"caso-"+i.id} className="scroll-mt-24 border-t py-3 text-sm">
                <summary className="cursor-pointer">
                  <strong>{e ? labels[e.state] : 'Por validar'}</strong> ·{' '}
                  {i.title}{' '}
                  {limit && open && (
                    <span className="font-medium">
                      {' '}
                      · {e && limit < b.today ? 'Vencido' : 'Plazo'} {limit}
                    </span>
                  )}
                  <span className="mt-1 block">{i.detail}</span>
                </summary>
                <p className="my-2 break-words text-xs cc-text-secondary">
                  Fuente · {i.ref}
                </p>
                {e && <p>Última decisión · {e.note}</p>}
                {tip && (
                  <p>
                    {tip.method} · {tip.action} · Responsable sugerido ·{' '}
                    {tip.owner}
                  </p>
                )}
                {need > 0 && (
                  <div className="my-3 rounded-lg bg-black/5 p-3">
                    <strong>
                      {options.length} de {need} proveedores vigentes ·{' '}
                      {canClose
                        ? 'Comparativa para comité'
                        : 'Faltan ofertas o revisión de la fuente'}
                    </strong>
                    {options.map((o, k) => (
                      <p key={o.id}>
                        {o.provider} · {o.reference} · $
                        {o.price.toLocaleString('es-CL')} + instalación $
                        {o.installation.toLocaleString('es-CL')} = $
                        {(o.price + o.installation).toLocaleString('es-CL')} ·
                        garantía {o.warranty} meses · hasta {o.expires}{' '}
                        {k === 0 && '· Menor total'}
                      </p>
                    ))}
                    {e?.state === 'active' && intake(i.id)}
                  </div>
                )}
                <form
                  className="mt-3 grid gap-2"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    const form = new FormData(ev.currentTarget);
                    void load({
                      ...Object.fromEntries(form),
                      action: 'decision',
                      id: i.id,
                      revision: e?.revision ?? 0,
                      state: (
                        ev.nativeEvent as SubmitEvent
                      ).submitter?.getAttribute('value'),
                      note: form.get('note'),
                      deadline: form.get('deadline') || null,
                    });
                  }}
                >
                  <label>
                    Plazo de seguimiento{' '}
                    <input
                      type="date"
                      name="deadline"
                      defaultValue={limit || ''}
                      className={button}
                    />
                  </label>
                  <textarea
                    required
                    minLength={5}
                    maxLength={600}
                    name="note"
                    aria-label="Fundamento"
                    className="rounded-lg border p-2"
                    placeholder="Indica responsable y próximo paso, evidencia de cierre o motivo del descarte."
                  />
                  {need > 0 && e?.state === 'active' && canClose && (
                    <fieldset className="grid gap-2">
                      <legend>
                        Cierre documental interno · Sin contratar ni pagar
                      </legend>
                      {draft && <button type="button" className={button} onClick={(event)=>{
                        const form=event.currentTarget.form;
                        if(!form)return;
                        const fields=['selected','approval','receipt','invoice','amount'] as const;
                        const controls=fields.map(name=>form.elements.namedItem(name));
                        if(controls.some(el=>!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)||el.value)){
                          fail('Para conservar tus cambios, solo se completa un formulario de cierre vacío.');
                          return;
                        }
                        controls.forEach((el,k)=>{if(el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.value=String(draft[fields[k]])});
                        fail('');
                      }}>Completar borrador con tres PDF · sin cerrar</button>}
                      <select
                        aria-label="Oferta aprobada"
                        name="selected"
                        className={button}
                      >
                        <option value="">Selecciona según el respaldo</option>
                        {options.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.provider} · {o.reference}
                          </option>
                        ))}
                      </select>
                      {[
                        ['approval', 'Referencia de aprobación'],
                        ['receipt', 'Recepción conforme'],
                        ['invoice', 'Folio de factura'],
                        ['amount', 'Monto final CLP'],
                      ].map(([name, label]) => (
                        <input
                          key={name}
                          className={button}
                          aria-label={label}
                          placeholder={label}
                          name={name}
                        />
                      ))}
                    </fieldset>
                  )}
                  <fieldset
                    disabled={busy || b.day !== b.today}
                    className="flex flex-wrap gap-2"
                  >
                    <button className={button} value="active">
                      {e?.state === 'active'
                        ? 'Actualizar seguimiento'
                        : 'Iniciar seguimiento'}
                    </button>
                    {e?.state === 'active' && canClose && (
                      <button className={button} value="closed">
                        Cerrar con evidencia
                      </button>
                    )}
                    {open && (
                      <button className={button} value="dismissed">
                        Descartar
                      </button>
                    )}
                  </fieldset>
                </form>
              </details>
            );
          })}
          <details className="border-t pt-3">
            <summary className="cursor-pointer font-semibold">
              Memoria institucional · {b.history.length}
            </summary>
            <input
              className="my-3 w-full rounded-lg border p-2"
              placeholder="Buscar por fuente, acuerdo o decisión"
              value={filter}
              onChange={(ev) => search(ev.target.value)}
            />
            {b.history
              .filter((h) =>
                [h.source.ref, h.source.detail, h.note, h.source.title]
                  .join(' ')
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              )
              .map((h) => (
                <article
                  key={h.item + h.revision}
                  className="break-words border-t py-3 text-sm"
                >
                  <strong>
                    {dateTime(h.created_at)} · {labels[h.state]} · v{h.revision}
                  </strong>
                  <p>{h.source.detail}</p>
                  {h.evidence && (
                    <p>
                      {h.evidence.offer.provider} · {h.evidence.approval} ·{' '}
                      {h.evidence.receipt} · {h.evidence.invoice} · $
                      {h.evidence.amount.toLocaleString('es-CL')} ·{' '}
                      {h.evidence.verified
                        ? 'Tres PDF coincidentes'
                        : 'Registro anterior sin cotejo de PDF'}
                    </p>
                  )}
                  <p>
                    {h.note} {h.deadline && ' · ' + h.deadline}
                  </p>
                  <small>
                    {h.source.ref} · Administrador {h.actor}
                  </small>
                </article>
              ))}
          </details>
        </>
      )}
    </section>
  );
}
