import {selectFlow} from './flowSelection';
import type {
  ControlOutlook,
  ControlDocument,
  ControlEvidence,
  ControlContract,
  ControlOverview,
} from '@/lib/types';

export function forecast(
  today: string,
  costs: { month: string; amount: number }[],
  charges: {
    month: string;
    amount: number;
    outstandingAmount: number;
    dueDate?: string | null;
  }[],
  includeSeries = false,
  adaptive = false,
): ControlOutlook | null {
  const sums = new Map<string, { bill: number; cost: number; debt: number }>();
  const incomplete = new Set<string>();
  for (const x of charges) {
    if (!x.dueDate || x.dueDate >= today) {
      incomplete.add(x.month);
      continue;
    }
    if (x.month >= today.slice(0, 7) || x.amount <= 0) continue;
    const s = sums.get(x.month) || { bill: 0, cost: 0, debt: 0 };
    s.bill += x.amount;
    s.debt += Math.max(0, Math.min(x.amount, x.outstandingAmount));
    sums.set(x.month, s);
  }
  for (const x of costs) {
    const s = sums.get(x.month);
    if (s) s.cost += x.amount;
  }
  const history = [...sums]
    .filter(([m, s]) => !incomplete.has(m) && s.cost > 0 && s.bill > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12);
  const series = history.slice(-6);
  const months = series.length;
  if (months < 2) return null;
  const total = (field: 'bill' | 'cost' | 'debt') =>
    series.reduce((sum, [, s]) => sum + s[field], 0);
  const cost = Math.round(total('cost') / months),
    bill = Math.round(total('bill') / months),
    arrears = total('debt'),
    rate = arrears / total('bill');
  const period = series[0][0] + ' a ' + series[months - 1][0];
  const scenarios = ['Base', 'Mejor cobranza', 'Estrés'].map((name, i) => {
    const factor = Math.min(1, Math.max(0, rate + [0, -0.1, 0.1][i]));
    const unpaid = Math.round(bill * factor);
    return {
      name,
      percent: Math.round(factor * 1000) / 10,
      unpaid,
      net: bill - unpaid - cost,
    };
  });
  const chosen = adaptive && includeSeries ? selectFlow(today,history.map(([month,row])=>({month,...row}))) : undefined;
  return { months, period, cost, bill, arrears, rate, scenarios,
    ...(chosen ? {...chosen.next, selection:{months:chosen.months,contiguous:chosen.contiguous,points:chosen.points}} : {}),
    ...(includeSeries ? {series:series.map(([month,row])=>({month,...row}))} : {}) };
}
export function rank(rows: ControlOverview[]) {
  return [...rows].sort(
    (a, b) =>
      Number(b.pending) - Number(a.pending) ||
      b.overdue - a.overdue ||
      (a.gap ?? 0) - (b.gap ?? 0) ||
      b.issues - a.issues,
  );
}
const normalize = (s: string) =>
  s.trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
export function readFields(content: string) {
  const fields = new Map<string, string>();
  for (const part of content.replace(/-- \d+ of \d+ --/gi, '').split(';')) {
    if (!part.trim()) continue;
    const m = part.trim().match(/^([^:;]+):\s*([^:;]+)$/);
    if (!m || fields.has(normalize(m[1]))) return null;
    fields.set(normalize(m[1]), normalize(m[2]));
  }
  return fields;
}
function matches(
  d: ControlDocument,
  expected: Record<string, string | number>,
) {
  const fields = readFields(d.content);
  return (
    fields?.size === Object.keys(expected).length &&
    Object.entries(expected).every(
      ([k, v]) => fields.get(k) === normalize(String(v)),
    )
  );
}
export function validContract(c: ControlContract, docs: ControlDocument[]) {
  return docs.find(
    (d) =>
      d.kind === 'CONTRATO' &&
      matches(d, {
        TIPO: 'CONTRATO',
        REFERENCIA: c.reference,
        PROVEEDOR: c.provider,
        CONCEPTO: c.concept,
        INICIO: c.starts,
        FIN: c.ends,
        TOPE: c.monthly_limit,
      }),
  );
}
export function validateClose(e: ControlEvidence, docs: ControlDocument[]) {
  const verified: Record<string, string> = {};
  for (const [key, kind, ref, status] of [
    ['approval', 'APROBACION', e.approval, 'APROBADA'],
    ['receipt', 'RECEPCION', e.receipt, 'CONFORME'],
    ['invoice', 'FACTURA', e.invoice, 'EMITIDA'],
  ]) {
    const doc = docs.find(
      (d) =>
        d.kind === kind &&
        matches(d, {
          TIPO: kind,
          REFERENCIA: ref,
          PROVEEDOR: e.offer.provider,
          OFERTA: e.offer.reference,
          TOTAL: e.amount,
          ESTADO: status,
        }),
    );
    if (!doc || !ref.trim() || Object.values(verified).includes(doc.digest))
      return null;
    verified[key] = doc.digest;
  }
  return verified;
}
export async function recover<T>(
  execute: (step: number) => Promise<T>,
  retryable: (err: unknown) => boolean,
) {
  try {
    return await execute(1);
  } catch (err) {
    if (!retryable(err)) throw err;
    return execute(2);
  }
}
