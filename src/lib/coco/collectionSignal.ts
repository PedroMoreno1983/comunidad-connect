import type { CollectionInput, CollectionSignal } from '@/lib/types';
import { todayInChile } from '@/lib/finance/chileDates';

const dayNumber = (date: string) => Date.parse(date + 'T00:00:00Z') / 86400000;
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Santiago',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
function visible(stamp: string | null, day: string, time: string) {
  if (!stamp) return false;
  const instant = new Date(stamp);
  if (!Number.isFinite(instant.getTime())) return false;
  const date = todayInChile(instant);
  return date < day || (date === day && clock.format(instant) <= time);
}
const median = (values: number[]) => {
  const v = values.slice().sort((a, b) => a - b);
  return (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2;
};
const iso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10);

// Only aggregate, registered amounts leave this function. A backdated
// transfer becomes observable at registration, never at its value date.
export function collectionSignal(input: CollectionInput): CollectionSignal {
  const { bills, payments, reports, bank, at } = input;
  const now = new Date(at),
    today = todayInChile(now);
  const known = bills.filter(
    (b) =>
      visible(b.created_at, today, clock.format(now)) &&
      b.due_date &&
      b.amount > 0,
  );
  const dates = [...new Set(known.map((b) => b.due_date))].sort();
  const active = dates.find((d) => d >= today);
  const due = active ?? dates.at(-1);
  if (!due) return { state: 'empty' };
  const replay = !active;
  const asOf = replay ? iso(dayNumber(due) - 1) : today;
  const time = replay ? '23:59:59' : clock.format(now);
  const lead = dayNumber(due) - dayNumber(asOf);
  const group = (d: string) => known.filter((b) => b.due_date === d);
  const target = group(due);
  if (
    target.length < 3 ||
    target.some((b) => b.month !== target[0].month) ||
    target.some((b) => !visible(b.created_at, asOf, time))
  )
    return { state: 'incomplete' };
  const linked = new Map<string, typeof payments>();
  for (const p of payments)
    if (p.expense_id) {
      const items = linked.get(p.expense_id) ?? [];
      items.push(p);
      linked.set(p.expense_id, items);
    }
  function metrics(rows: typeof bills, cut: string) {
    let total = 0,
      received = 0;
    for (const b of rows) {
      total += b.amount;
      const paid = (linked.get(b.id) ?? [])
        .filter((p) => visible(p.created_at, cut, time) && p.paid_at <= cut)
        .reduce((s, p) => s + p.amount, 0);
      const settled =
        !linked.has(b.id) &&
        b.status === 'paid' &&
        visible(b.paid_at, cut, time);
      received += settled ? b.amount : Math.max(0, Math.min(b.amount, paid));
    }
    return { total, rate: received / total, received };
  }
  const current = metrics(target, asOf);
  const previous = dates
    .filter((d) => d < due && d < asOf)
    .reverse()
    .map(group)
    .filter(
      (g) =>
        g.length === target.length &&
        g.every((b) => visible(b.created_at, asOf, time)),
    );
  const rates = previous
    .flatMap((g) => {
      const cut = iso(dayNumber(g[0].due_date) - lead);
      return g.every((b) => visible(b.created_at, cut, time))
        ? [metrics(g, cut).rate]
        : [];
    })
    .slice(0, 6);
  const typical = rates.length >= 3 ? median(rates) : null;
  const last = previous[0];
  const prevMonth = new Date(target[0].month + '-01T00:00:00Z');
  prevMonth.setUTCMonth(prevMonth.getUTCMonth() - 1);
  const change =
    last && last.every((x) => x.month === prevMonth.toISOString().slice(0, 7))
      ? current.total / metrics(last, asOf).total - 1
      : null;
  const ids = new Set(target.map((b) => b.id));
  const pending = reports.some(
    (r) =>
      ids.has(r.expense_id) &&
      visible(r.created_at, asOf, time) &&
      (r.status === 'pending' ||
        (r.reviewed_at && !visible(r.reviewed_at, asOf, time))),
  );
  // Current bank status cannot reconstruct which credits were unmatched in the past.
  const unallocated = payments.some(
    (p) =>
      !p.expense_id &&
      visible(p.created_at, asOf, time) &&
      p.paid_at <= asOf &&
      dayNumber(p.paid_at) >= dayNumber(asOf) - 30,
  );
  const needsCheck =
    pending ||
    unallocated ||
    (!replay &&
      bank.some(
        (b) =>
          b.amount > 0 &&
          b.status === 'pending' &&
          b.txn_date <= today &&
          dayNumber(b.txn_date) >= dayNumber(today) - 30,
      ));
  const open = current.received < current.total;
  const lag = open && typical !== null && typical - current.rate >= 0.2 - 1e-9;
  const rise = open && change !== null && change >= 0.1 - 1e-9;
  const state = !open
    ? 'covered'
    : needsCheck
      ? 'reconcile'
      : lag
        ? 'lag'
        : rise
          ? 'rise'
          : typical === null
            ? 'limited'
            : 'normal';
  return {
    state,
    replay,
    due,
    asOf,
    lead,
    comparisons: rates.length,
    percent: Math.round(current.rate * 100),
    typical: typical === null ? null : Math.round(typical * 100),
    change: change === null ? null : Math.round(change * 1000) / 10,
    outstanding: current.total - current.received,
  };
}

export function describeCollection(s: CollectionSignal) {
  if (!('due' in s))
    return s.state === 'empty'
      ? 'Sin cobros con vencimiento registrado.'
      : s.state === 'unavailable'
        ? 'Datos no disponibles. Repite la revisión.'
        : 'No hay suficientes cargos comparables emitidos antes del corte.';
  const actions = {
    covered: 'El monto emitido figura cubierto.',
    reconcile:
      'Revisa las transferencias y los abonos por conciliar antes de interpretar el saldo.',
    lag: 'La recaudación registrada va más lenta. Revisa el registro de pagos y la conciliación.',
    rise: 'Aumentó el cobro frente al período anterior. Revisa el desglose y la previsión de caja.',
    limited: 'Faltan períodos comparables para evaluar el ritmo de pago.',
    normal: 'Sin señales destacadas al corte. Sigue revisando la recaudación.',
  };
  return [
    (s.replay
      ? 'Simulación histórica al cierre del ' + s.asOf + ' · sin alerta activa'
      : 'Revisión del ' + s.asOf) +
      ' · vencimiento ' +
      s.due +
      '.',
    'Cobertura registrada ' +
      s.percent +
      ' %' +
      (s.typical === null
        ? ''
        : ' · mediana ' +
          s.typical +
          ' % en ' +
          s.comparisons +
          ' períodos al mismo plazo') +
      '.',
    (s.change === null
      ? ''
      : 'Variación del cobro medio por cargo ' +
        (s.change > 0 ? '+' : '') +
        s.change.toLocaleString('es-CL') +
        ' %. ') +
      'Saldo sin cobertura registrada $' +
      s.outstanding.toLocaleString('es-CL') +
      '.',
    s.replay ? 'Lectura retrospectiva · ' + actions[s.state] : actions[s.state],
    s.replay
      ? 'Reconstrucción con registros disponibles. No reconstruye la conciliación bancaria pasada.'
      : 'El saldo puede incluir pagos aún no registrados.',
    'Indicador comunitario. No confirma un impago ni autoriza cobros.',
  ].join('\n');
}
