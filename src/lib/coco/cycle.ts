import type {
  ControlBoard,
  ControlDocument,
  ControlEvidence,
  ControlItem,
  ControlOffer,
  ControlOutlook,
  ControlCycle,
  ControlPath,
} from '@/lib/types';
import { comparable } from './controlProgress';
import { readFields, validateClose } from './assuranceRules';
import { proof } from './supervisionRules';
import { DEFAULT_COMMUNITY_ID } from '@/lib/agent-center/domain';

const normalized = (s: string) =>
  s.normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase();
export function invoiceUsed(b: ControlBoard, e: ControlEvidence) {
  return b.history.some(
    (h) =>
      h.evidence &&
      ((h.evidence.verified?.invoice &&
        h.evidence.verified.invoice === e.verified?.invoice) ||
        (normalized(h.evidence.invoice) === normalized(e.invoice) &&
          normalized(h.evidence.offer.provider) ===
            normalized(e.offer.provider))),
  );
}
export const cycleEnabled = (community: string) =>
  community === DEFAULT_COMMUNITY_ID;

// Sequential evaluation uses only months preceding each observed cost.
export function costModel(f?: ControlOutlook | null) {
  const series = f?.series ?? [];
  const costs = series.map((x) => x.cost);
  const continuous = series.every(
    (x, i) =>
      !i ||
      Date.parse(x.month + '-01') - Date.parse(series[i - 1].month + '-01') <=
        31 * 86400000,
  );
  if (
    costs.length < 4 ||
    !continuous ||
    costs.some((x) => !Number.isFinite(x) || x <= 0)
  )
    return { trend: 0, error: null };
  const fit = (sample: number[]) => {
    const avg = sample.reduce((a, b) => a + b, 0) / sample.length;
    const slope = (sample.at(-1)! - sample[0]) / (sample.length - 1);
    return Math.round(Math.max(-avg * 0.05, Math.min(avg * 0.05, slope)));
  };
  let flat = 0,
    adjusted = 0;
  for (let i = 3; i < costs.length; i++) {
    const past = costs.slice(0, i);
    const baseline = past.reduce((a, b) => a + b, 0) / i;
    flat += Math.abs(costs[i] - baseline);
    adjusted += Math.abs(costs[i] - (baseline + (fit(past) * (i + 1)) / 2));
  }
  return {
    trend: adjusted < flat ? fit(costs) : 0,
    error: Math.round(Math.min(flat, adjusted) / (costs.length - 3)),
  };
}

export function horizon(today: string, f?: ControlOutlook | null) {
  if (
    !f ||
    f.months < 2 ||
    ![f.bill, f.cost, f.rate].every(Number.isFinite) ||
    f.bill <= 0 ||
    f.cost <= 0 ||
    f.rate < 0 ||
    f.rate > 1
  )
    return [];
  if (f.selection) return f.selection.points;
  const date = new Date(today.slice(0, 7) + '-01T00:00:00Z');
  const { trend } = costModel(f);
  const forecast = (delta: number, n: number) =>
    n *
      (f.bill -
        Math.round(f.bill * Math.min(1, Math.max(0, f.rate + delta))) -
        f.cost) -
    Math.round((trend * n * (f.months + n)) / 2);
  return [1, 2, 3].map((n) => {
    date.setUTCMonth(date.getUTCMonth() + 1);
    return {
      month: date.toISOString().slice(0, 7),
      base: forecast(0, n),
      stress: forecast(0.1, n),
      better: forecast(-0.1, n),
    };
  });
}

// Only unambiguous document sets can populate a draft. The server rechecks on approval.
function match(
  o: ControlOffer,
  docs: ControlDocument[],
  options: ControlOffer[],
  need: number,
) {
  const key = (s: string) =>
    s.normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase();
  const relevant = docs.filter((d) => {
    const fields = readFields(d.content);
    return (
      fields?.get('OFERTA') === key(o.reference) &&
      fields.get('PROVEEDOR') === key(o.provider)
    );
  });
  const one = (kind: string) => {
    const rows = relevant.filter((d) => d.kind === kind);
    return rows.length === 1 ? rows[0].reference : null;
  };
  const e = proof(
    {
      approval: one('APROBACION'),
      receipt: one('RECEPCION'),
      invoice: one('FACTURA'),
      selected: o.id,
      amount: o.price + o.installation,
    },
    options,
    need,
  );
  if (!e) return null;
  const verified = validateClose(e, relevant);
  return verified ? { ...e, verified } : null;
}
export function cycle(b: ControlBoard, docs: ControlDocument[]): ControlCycle {
  const groups = new Map<string, ControlBoard['history']>();
  for (const event of b.history) {
    const group = groups.get(event.item) ?? [];
    group.push(event);
    groups.set(event.item, group);
  }
  const memory = [];
  let reopened = 0,
    closed = 0,
    discarded = 0,
    unconfirmed = 0;

  for (const [id, events] of groups) {
    events.sort((a, z) => z.revision - a.revision);
    const last = events[0];
    const returns = events.filter(
      (e, n) =>
        e.state === 'active' &&
        events[n + 1] &&
        events[n + 1].state !== 'active',
    ).length;
    reopened += returns;
    if (last.state === 'closed') closed++;
    if (last.state === 'dismissed') discarded++;

    const evidence = last.evidence;
    let check = '';
    if (
      last.state === 'closed' &&
      (evidence || b.report.extra?.insights[id]?.count)
    ) {
      const fresh = evidence && validateClose(evidence, docs);
      const ok =
        fresh &&
        ['approval', 'receipt', 'invoice'].every(
          (k) => fresh[k] === evidence?.verified?.[k],
        );
      check = ok ? 'Cierre cotejado de nuevo' : 'Revisar respaldo del cierre';
      if (!ok) unconfirmed++;
    }
    memory.push({
      id,
      title: last.source.detail,
      returns,
      state: last.state,
      check,
      date: last.created_at,
      steps: events.length,
    });
  }
  const paths: ControlPath[] = [];
  const items = b.report.items;
  let missingActions = 0,
    overdue = 0;
  for (const i of items) {
    const event = groups.get(i.id)?.[0];
    const tip = b.report.extra?.insights[i.id];
    if (
      i.kind === 'agreement' &&
      (!tip?.action?.trim() ||
        !tip.owner?.trim() ||
        normalized(tip.owner) === 'POR ASIGNAR')
    )
      missingActions++;
    if (!event || event.state !== 'active') continue;
    const due = event.deadline ?? i.deadline;
    if (due && due < b.today) overdue++;
    const need = tip?.count || 0;
    const offers = comparable(b.offers ?? [], i.id, b.today);
    const prior = memory.find((x) => x.id === i.id);
    let draft: ControlEvidence | null = null;
    let next = 'Comprobar resultado y registrar evidencia';
    if (b.day !== b.today) next = 'Actualizar revisión antes de decidir';
    else if (i.title.startsWith('Fuente modificada'))
      next = 'Revisar la fuente modificada';
    else if (need > offers.length)
      next = 'Faltan ' + (need - offers.length) + ' ofertas vigentes';
    else if (need) {
      const candidates = offers
        .map((o) => match(o, docs, offers, need))
        .filter((x) => x !== null);
      if (candidates.length !== 1)
        next = candidates.length
          ? 'Resolver coincidencias múltiples'
          : 'Revisar aprobación, recepción y factura';
      else if (invoiceUsed(b, candidates[0]))
        next = 'Factura ya utilizada. Revisar el cierre anterior';
      else {
        draft = candidates[0];
        next = 'Revisar cierre propuesto';
      }
    }
    if (prior?.returns) next = 'Revisar causa de reapertura. ' + next;
    paths.push({
      id: i.id,
      detail: i.detail,
      due,
      draft,
      next,
      returns: prior?.returns ?? 0,
    });
  }
  // Never offer the same invoice to more than one workflow.
  const invoices = paths.map((p) => p.draft?.verified?.invoice);
  for (const p of paths)
    if (
      p.draft &&
      invoices.filter((x) => x === p.draft?.verified?.invoice).length > 1
    ) {
      p.draft = null;
      p.next = 'Factura asociada a varios casos. Revisar manualmente';
    }
  paths.sort(
    (a, z) =>
      (a.due || '9999').localeCompare(z.due || '9999') || z.returns - a.returns,
  );
  const gaps = b.report.expenses - b.report.verified;
  const flags = new Set(
    items
      .filter((i) =>
        [
          'Sin respaldo adjunto',
          'Documento sin verificar',
          'Diferencia de monto',
        ].includes(i.title),
      )
      .map((i) => i.ref),
  ).size;
  const quality = {
    score: b.report.extra?.score,
    gaps,
    flags,
    missingActions,
    unconfirmed,
    overdue,
    reopened,
    closed,
    discarded,
    ready: paths.filter((p) => p.draft).length,
    reviewed: groups.size,
    expenses: b.report.expenses,
    verified: b.report.verified,
  };
  return {
    memory,
    paths,
    quality,
    ...(b.report.extra?.forecast?.selection ? {trend:0,error:null} : costModel(b.report.extra?.forecast)),
    horizon: horizon(b.today, b.report.extra?.forecast),
  };
}

// Check recommendations against source rows, independently of the alert generator.
export function scoreReceipts(
  rows: { id: string; amount: number; pdf: { amount: number | null } | null }[],
  items: ControlItem[],
) {
  const expected = new Set(
    rows.filter((x) => x.pdf?.amount !== x.amount).map((x) => x.id),
  );
  const reported = new Set(
    items
      .filter((i) =>
        [
          'Sin respaldo adjunto',
          'Documento sin verificar',
          'Diferencia de monto',
        ].includes(i.title),
      )
      .map((i) => i.ref.split(' · ').at(-1)),
  );
  const hits = [...expected].filter((id) => reported.has(id)).length;
  return { hits, missed: expected.size - hits, extra: reported.size - hits };
}
