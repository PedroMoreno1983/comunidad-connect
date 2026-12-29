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
  const ids = new Set(target.map((b) => b.id));
  const pendingAt = (cut: string) => {
    const amounts = new Map<string, number>();
    for (const r of reports) {
      if (!ids.has(r.expense_id) || !visible(r.created_at, cut, time)) continue;
      if (
        r.status !== 'pending' &&
        (!r.reviewed_at || visible(r.reviewed_at, cut, time))
      )
        continue;
      // With no reported amount only an upper bound is known.
      const value = r.amount == null ? Infinity : Number(r.amount);
      if (value > 0)
        amounts.set(r.expense_id, (amounts.get(r.expense_id) ?? 0) + value);
    }
    return amounts;
  };
  function metrics(rows: typeof bills, cut: string) {
    const amounts =
      rows === target ? pendingAt(cut) : new Map<string, number>();
    const paidUnits = new Set<string>();
    const openUnits = new Set<string>();
    const seen = new Set<string>();
    let partial = 0,
      openCount = 0,
      disputed = 0;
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
      const applied = settled
        ? b.amount
        : Math.max(0, Math.min(b.amount, paid));
      received += applied;
      if (b.unit_id) {
        // Ambiguous multiple charges cannot establish a per-unit cadence.
        if (seen.has(b.unit_id)) {
          paidUnits.delete(b.unit_id);
          openUnits.delete(b.unit_id);
        } else {
          seen.add(b.unit_id);
          (applied < b.amount ? openUnits : paidUnits).add(b.unit_id);
        }
      }
      if (applied < b.amount) {
        openCount++;
        if (amounts.has(b.id))
          disputed += Math.min(b.amount - applied, amounts.get(b.id)!);
        else if (applied > 0) partial++;
      }
    }
    return {
      total,
      rate: received / total,
      received,
      paidUnits,
      openUnits,
      pending: amounts.size > 0,
      partial,
      openCount,
      disputed,
    };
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
  const calendar = (days: number) =>
    previous
      .flatMap((g) => {
        const cut = iso(dayNumber(g[0].due_date) - days);
        return g.every((b) => visible(b.created_at, cut, time))
          ? [metrics(g, cut)]
          : [];
      })
      .slice(0, 6);
  const history = calendar(lead);
  const rates = history.map((x) => x.rate);
  const typical = rates.length >= 3 ? median(rates) : null;
  const last = previous[0];
  const prevMonth = new Date(target[0].month + '-01T00:00:00Z');
  prevMonth.setUTCMonth(prevMonth.getUTCMonth() - 1);
  const change =
    last && last.every((x) => x.month === prevMonth.toISOString().slice(0, 7))
      ? current.total / metrics(last, asOf).total - 1
      : null;
  // Current bank status cannot reconstruct which credits were unmatched in the past.
  const unallocated = payments.some(
    (p) =>
      !p.expense_id &&
      visible(p.created_at, asOf, time) &&
      p.paid_at <= asOf &&
      dayNumber(p.paid_at) >= dayNumber(asOf) - 30,
  );
  const needsCheck =
    current.pending ||
    unallocated ||
    (!replay &&
      bank.some(
        (b) =>
          b.amount > 0 &&
          b.status === 'pending' &&
          b.txn_date <= today &&
          dayNumber(b.txn_date) >= dayNumber(today) - 30,
      ));
  // Compare the community with its own payment calendar at two successive
  // Chilean cutoffs. Never count unconfirmed reports as money received.
  const open = current.received < current.total;
  const rise = open && change !== null && change >= 0.1 - 1e-9;
  const gap = typical === null ? 0 : typical - current.rate;
  const spread =
    typical === null ? 0 : median(rates.map((x) => Math.abs(x - typical)));
  const yesterday = iso(dayNumber(asOf) - 1);
  const comparableYesterday = target.every((b) =>
    visible(b.created_at, yesterday, time),
  );
  const prior =
    (gap >= 0.1 || lead <= 2) && comparableYesterday ? calendar(lead + 1) : [];
  const past = prior.length >= 3 ? metrics(target, yesterday) : null;
  const persistent =
    gap >= 0.1 &&
    !!past &&
    median(prior.map((x) => x.rate)) -
      (past.received + past.disputed) / past.total >=
      0.1 - 1e-9;
  // A report can explain at most the outstanding portion of its own charge.
  // This upper bound affects confidence only; the actual balance stays unchanged.
  const unexplained = gap - current.disputed / current.total;
  const partialShare = current.partial / target.length;
  const unusualPartial =
    typical !== null &&
    current.partial > 0 &&
    partialShare >
      median(history.map((x) => x.partial / target.length)) + 0.05 &&
    typical >= 0.4 &&
    lead <= 5;
  const unusualPace =
    unexplained >= Math.max(current.pending ? 0.25 : 0.15, 2 * spread) - 1e-9;
  const strong = unexplained >= Math.max(0.35, 3 * spread) - 1e-9;
  const slower =
    unusualPace &&
    (persistent || (!current.pending && lead <= 1 && current.rate < 0.6));
  const high = strong && (persistent || lead <= 2) && !needsCheck;
  const isolated =
    lead <= 3 &&
    current.openCount === 1 &&
    !needsCheck &&
    rates.length >= 3 &&
    rates.every((x) => x >= 0.9999);

  // A single missing charge can be invisible in the rounded percentage.
  // Require an unusual count at two cuts or a normally clear ledger.
  const usualOpen = past ? median(prior.map((x) => x.openCount)) : 0;
  const smallGap =
    lead === 1 &&
    open &&
    !needsCheck &&
    typical !== null &&
    current.rate >= 0.6 &&
    current.openCount <= Math.ceil(target.length / 4) &&
    ((current.openCount === 1 &&
      median(history.map((x) => x.openCount)) === 0) ||
      (!!past &&
        !past.pending &&
        history.filter((x) => x.openCount < current.openCount).length >=
          history.length * 0.6 &&
        (past.openCount > usualOpen ||
          (past.openCount === usualOpen &&
            past.rate + 0.01 < median(prior.map((x) => x.rate))))));
  // Only signal the aggregate. Require two days of grace beyond a stable
  // payment window, with enough paid peers to rule out a batch delay.
  const unitDelay =
    lead >= 1 &&
    lead <= 3 &&
    !needsCheck &&
    typical !== null &&
    current.rate >= 0.6 &&
    current.openUnits.size > 0 &&
    current.openCount <= Math.ceil(target.length / 4) &&
    (() => {
      const earlier = calendar(lead + 2);
      return (
        earlier.length >= 3 &&
        [...current.openUnits].some((id) =>
          earlier.every((period) => period.paidUnits.has(id)),
        )
      );
    })();
  const medium = slower || unusualPartial || isolated || smallGap || unitDelay;
  // A community-wide absence of postings may reflect batch processing.
  // Defer only while ambiguous, never beyond the due date.
  const resuming =
    lead === 1 &&
    current.rate < 0.5 &&
    past?.received === 0 &&
    !past.pending &&
    median(prior.map((x) => x.rate)) >= 0.4 &&
    current.partial === 0 &&
    current.received > 0;
  const earlySilence =
    current.received === 0 &&
    !needsCheck &&
    lead > 1 &&
    lead <= 3 &&
    persistent &&
    typical !== null &&
    typical >= 0.95 &&
    rates.every((x) => x >= 0.8);
  const watch =
    !needsCheck &&
    (high || medium) &&
    ((current.received === 0 && lead > 1 && !earlySilence) || resuming);

  const level = !open
    ? 'low'
    : typical === null
      ? 'unknown'
      : watch
        ? 'watch'
        : high
          ? 'high'
          : medium
            ? 'medium'
            : 'low';
  const alert = level === 'high' || level === 'medium';
  const scope = !open
    ? 'covered'
    : current.received === 0
      ? 'none'
      : current.openCount === 1
        ? 'isolated'
        : current.openCount / target.length >= 0.5
          ? 'broad'
          : 'limited';
  // Keep the prior operational state for stored reports and integrations.
  const state = !open
    ? 'covered'
    : needsCheck
      ? 'reconcile'
      : level === 'watch'
        ? 'watch'
        : alert
          ? 'lag'
          : rise
            ? 'rise'
            : typical === null
              ? 'limited'
              : 'normal';
  return {
    state,
    assessment: {
      level,
      smallGap,
      unitDelay,
      earlySilence,
      reconcile: needsCheck,
      scope,
      partial: current.partial > 0,
      rise,
      persistent,
      unusualPartial,
      spread: typical === null ? null : Math.round(spread * 100),
    },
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
    watch: 'En observación. Verifica el registro de pagos.',
    covered: 'El monto emitido figura cubierto.',
    reconcile:
      'Revisa las transferencias y los abonos por conciliar antes de interpretar el saldo.',
    lag: 'La recaudación registrada va más lenta. Revisa el registro de pagos y la conciliación.',
    rise: 'Aumentó el cobro frente al período anterior. Revisa el desglose y la previsión de caja.',
    limited: 'Faltan períodos comparables para evaluar el ritmo de pago.',
    normal: 'Sin señales destacadas al corte. Sigue revisando la recaudación.',
  };
  const a = s.assessment;
  const levels = {
    watch: 'En observación',
    low: 'Bajo',
    medium: 'Medio',
    high: 'Alto',
    unknown: 'Sin historial suficiente',
  };
  const scopes = {
    none: 'Sin recaudación registrada',
    broad: 'Al menos la mitad de los cargos sigue abierta',
    limited: 'Saldo en menos de la mitad de los cargos',
    isolated: 'Un cargo pendiente',
    covered: 'Cobro cubierto',
  };
  const evidence = a
    ? [
        'Riesgo de recaudación · ' +
          levels[a.level] +
          (s.replay ? ' (histórico)' : ''),
        scopes[a.scope] + (a.partial ? ' · con abonos parciales' : '') + '.',
        a.level === 'watch'
          ? s.replay
            ? 'Los primeros pagos aparecieron en la víspera.'
            : a.scope === 'none'
              ? 'Sin registros de pago. Revisa posibles demoras de registro y vuelve a evaluar en la víspera.'
              : 'Se registraron los primeros pagos desde el corte anterior. Revisa el próximo corte.'
          : a.scope === 'none' && s.lead === 1
            ? 'Sin pagos registrados en la víspera. Comprueba si hubo demoras de registro.'
            : '',
        a.earlySilence
          ? 'Sin pagos registrados en dos cortes. La cobertura habitual a esta altura era casi completa.'
          : '',
        a.unitDelay
          ? 'Hay cargos abiertos al menos dos días después del ritmo habitual de pago de su unidad.'
          : '',
        a.smallGap && a.level === 'medium'
          ? 'Hay más cargos abiertos de lo habitual cerca del vencimiento.'
          : '',
        a.unusualPartial
          ? 'Más abonos parciales de lo habitual cerca del vencimiento.'
          : '',
        a.rise ? 'Alza del cobro. Por sí sola no activa una alerta.' : '',
        a.persistent
          ? 'El ritmo quedó por debajo de lo habitual en dos cortes diarios.'
          : '',
        a.reconcile
          ? 'Conciliación pendiente. Verifica los abonos antes de interpretar el saldo.'
          : '',
        s.replay || a.level === 'watch'
          ? ''
          : a.level === 'high'
            ? 'Revisa hoy los ingresos registrados y la disponibilidad de caja.'
            : a.level === 'medium'
              ? 'Compara el saldo con los comprobantes y revisa el siguiente corte.'
              : a.level === 'unknown'
                ? 'Se necesitan tres períodos comparables para evaluar el ritmo.'
                : s.outstanding
                  ? 'Mantén el seguimiento habitual.'
                  : '',
      ]
        .filter(Boolean)
        .join('\n')
    : actions[s.state];
  return [
    (s.replay
      ? 'Simulación histórica al cierre del ' + s.asOf + ' · sin alerta activa'
      : 'Revisión del ' + s.asOf) +
      ' · vencimiento ' +
      s.due +
      '.',
    evidence,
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
    s.replay
      ? 'Reconstrucción con registros disponibles. No reconstruye la conciliación bancaria pasada.'
      : 'El saldo puede incluir pagos aún no registrados.',
    'Indicador comunitario. No confirma un impago ni autoriza cobros.',
  ]
    .filter(Boolean)
    .join('\n');
}
