import { it, expect } from 'vitest';
import {
  cycle,
  cycleEnabled,
  costModel,
  horizon,
  scoreReceipts,
} from '@/lib/coco/cycle';
import { forecast } from '@/lib/coco/assuranceRules';
import type { ControlBoard, ControlItem } from '@/lib/types';
const day = '2026-12-28';
const item: ControlItem = {
  id: 'i',
  kind: 'agreement',
  title: 'LED',
  ref: 'Acta',
  detail: 'Cotizar',
  deadline: null,
};
const event = {
  state: 'active' as const,
  actor: 'a',
  source: item,
  item: 'i',
  revision: 1,
  note: 'Inicio',
  deadline: '2026-12-26',
  created_at: day,
};
const offer = {
  id: 'a',
  item: 'i',
  price: 100,
  installation: 50,
  provider: 'Demo',
  reference: 'SIM',
  warranty: 2,
  expires: day,
};
const board = (): ControlBoard => ({
  day,
  today: day,
  checked_at: day,
  history: [event],
  offers: [offer],
  report: {
    items: [item],
    verified: 1,
    expenses: 2,
    total: 200,
    from: day,
    minutes: 1,
    extra: {
      suppliers: [],
      bank: 0,
      contracts: 0,
      matched: 0,
      sample: 0,
      semantic: false,
      insights: {
        i: {
          action: 'Cotizar',
          owner: 'Por asignar',
          method: 'test',
          count: 1,
        },
      },
    },
  },
});
const docs = ['APROBACION', 'RECEPCION', 'FACTURA'].map((kind, k) => ({
  kind,
  reference: kind,
  digest: String(k),
  content:
    'TIPO: ' +
    kind +
    '; REFERENCIA: ' +
    kind +
    '; PROVEEDOR: Demo; OFERTA: SIM; TOTAL: 150; ESTADO: ' +
    ['APROBADA', 'CONFORME', 'EMITIDA'][k] +
    ';',
}));
it('enables only the demo', () => {
  expect(cycleEnabled('00000000-0000-0000-0000-000000000000')).toBe(true);
  expect(cycleEnabled('other')).toBe(false);
});
it('prepares a draft without deciding and catches missing owners', () => {
  const b = board(),
    before = JSON.stringify(b),
    r = cycle(b, docs);
  expect(r.paths[0].draft?.amount).toBe(150);
  expect(r.quality).toMatchObject({ ready: 1, missingActions: 1, overdue: 1 });
  expect(JSON.stringify(b)).toBe(before);
});
it('learns from reopenings and blocks invoice reuse even with new bytes', () => {
  const b = board(),
    evidence = cycle(b, docs).paths[0].draft;
  b.history.push(
    { ...event, revision: 2, state: 'closed', evidence },
    { ...event, revision: 3 },
  );
  const r = cycle(
    b,
    docs.map((d) => ({ ...d, digest: d.digest + 'x' })),
  );
  expect(r.quality.reopened).toBe(1);
  expect(r.paths[0].draft).toBeNull();
  expect(r.paths[0].next).toContain('ya utilizada');
});
it('checks closure receipts again and flags missing proof', () => {
  const b = board(),
    evidence = cycle(b, docs).paths[0].draft;
  b.history.push({ ...event, revision: 2, state: 'closed', evidence });
  expect(cycle(b, docs).quality.unconfirmed).toBe(0);
  expect(cycle(b, []).quality.unconfirmed).toBe(1);
  expect(cycle(b, docs).paths).toHaveLength(0);
});
it.each([
  'missing',
  'expired',
  'changed',
  'ambiguous',
  'stale',
  'source',
  'duplicate',
])('withholds %s drafts', (mode) => {
  const b = board(),
    d = structuredClone(docs);
  if (mode === 'expired') b.offers = [{ ...offer, expires: '2025-01-01' }];
  if (mode === 'changed') d[0].content = d[0].content.replace('150', '151');
  if (mode === 'ambiguous') d.push(d[1]);
  if (mode === 'missing') d.pop();
  if (mode === 'duplicate') d[1].digest = d[0].digest;
  if (mode === 'stale') b.day = '2026-12-01';
  if (mode === 'source')
    b.report.items = [{ ...item, title: 'Fuente modificada' }];
  expect(cycle(b, d).paths[0].draft).toBeNull();
});
it('counts omissions and false alerts independently', () => {
  const rows = [1, 2, 3].map((n) => ({
    id: String(n),
    amount: 100,
    pdf: n === 1 ? { amount: 100 } : null,
  }));
  expect(
    scoreReceipts(
      rows,
      ['1', '2'].map((ref) => ({
        ...item,
        ref,
        title: 'Sin respaldo adjunto',
      })),
    ),
  ).toEqual({ hits: 1, missed: 1, extra: 1 });
});
it('rolls over years and compares sequential predictions only with sufficient history', () => {
  const rows = [100, 104, 108, 112].map((amount, i) => ({
    month: '2026-0' + (i + 1),
    amount,
  }));
  const f = forecast(
    day,
    rows,
    rows.map((x) => ({
      ...x,
      amount: 150,
      outstandingAmount: 30,
      dueDate: '2026-10-01',
    })),
    true,
  )!;
  expect(costModel(f)).toEqual({ trend: 4, error: 0 });
  expect(horizon(day, f).map((m) => m.month)).toEqual([
    '2027-01',
    '2027-02',
    '2027-03',
  ]);
  expect(horizon(day, f)[2].base).toBe(0);
  expect(horizon(day, null)).toEqual([]);
  expect(costModel({ ...f, series: undefined }).error).toBeNull();
});
