import { it, expect, vi } from 'vitest';
import type { CollectionInput } from '@/lib/types';
import {
  collectionSignal as signal,
  describeCollection,
} from '@/lib/coco/collectionSignal';
import { collectionReview } from '@/lib/coco/collectionReview';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
  getSupabaseAdmin: () => {
    throw Error('unavailable');
  },
}));
const fixture = (): CollectionInput => ({
  at: '2026-12-04T18:00:00Z',
  reports: [],
  bank: [],
  payments: [],
  bills: Array.from({ length: 5 }, (_, i) =>
    Array.from({ length: 4 }, (_, j) => {
      const m = '2026-' + String(8 + i).padStart(2, '0');
      const month = '2026-' + String(7 + i).padStart(2, '0');
      return {
        id: 'internal-' + i + j,
        month,
        amount: 100000,
        created_at: month + '-25T12:00:00Z',
        due_date: m + '-05',
        paid_at: i === 4 ? null : m + '-04T14:00:00Z',
        status: i === 4 ? 'pending' : 'paid',
      };
    }),
  ).flat(),
});
it('detects a first slowdown before maturity without exposing identities', () => {
  const s = signal(fixture());
  expect(s).toMatchObject({
    state: 'lag',
    lead: 1,
    typical: 100,
    percent: 0,
    outstanding: 400000,
    replay: false,
  });
  expect(JSON.stringify(s)).not.toContain('internal-');
  expect(describeCollection(s)).toContain('No confirma');
});
it('does not use later hours of the same day, even across DST', () => {
  const x = fixture();
  x.at = '2026-12-04T10:00:00Z';
  expect(signal(x)).toMatchObject({ state: 'normal', typical: 0 });
});
it('warns about a bill jump even before payments normally begin', () => {
  const x = fixture();
  x.at = '2026-11-27T18:00:00Z';
  x.bills.slice(-4).forEach((b) => (b.amount = 110000));
  expect(signal(x)).toMatchObject({ state: 'rise', change: 10, lead: 8 });
});
it('uses posting time and caps duplicate and partial payments per bill', () => {
  const x = fixture();
  const p = {
    expense_id: 'internal-40',
    amount: 60000,
    paid_at: '2026-12-02',
    created_at: '2026-12-04T12:00:00Z',
  };
  x.payments = [
    p,
    p,
    { ...p, expense_id: 'internal-41' },
    { ...p, expense_id: 'internal-42', created_at: '2026-12-06T14:00:00Z' },
  ];
  Object.assign(x.bills.at(-2)!, {
    paid_at: '2026-12-02T14:00:00Z',
    status: 'paid',
  });
  expect(signal(x)).toMatchObject({
    state: 'lag',
    percent: 40,
    outstanding: 240000,
  });
});
it('prioritizes reconciliation for pending deposits and transfer reports', () => {
  const x = fixture();
  x.bank = [{ amount: 10000, txn_date: '2026-12-04', status: 'pending' }];
  expect(signal(x).state).toBe('reconcile');
  x.bank[0].status = 'matched';
  expect(signal(x).state).toBe('lag');
  x.reports = [
    {
      expense_id: 'internal-40',
      status: 'confirmed',
      created_at: '2026-12-04T12:00:00Z',
      reviewed_at: '2026-12-06T12:00:00Z',
    },
  ];
  expect(signal(x).state).toBe('reconcile');
  x.at = '2026-12-28T15:00:00Z';
  expect(signal(x)).toMatchObject({
    state: 'reconcile',
    replay: true,
    asOf: '2026-12-04',
  });
});
it('separates replay from live signals and excludes charges entered after maturity', () => {
  const x = fixture();
  x.at = '2026-12-29T13:00:00Z';
  x.bills.slice(-8, -4).forEach((b) => (b.created_at = '2026-11-22T12:00:00Z'));
  x.bills.slice(-4).forEach((b) => {
    b.amount = 113132;
    b.status = 'paid';
    b.paid_at = '2026-12-06T12:00:00Z';
  });
  expect(signal(x)).toMatchObject({
    state: 'lag',
    change: 13.1,
    comparisons: 3,
    replay: true,
    percent: 0,
  });
  expect(describeCollection(signal(x))).toContain('sin alerta activa');
});
it('protects small cohorts, absent or incomplete history and paid periods', () => {
  const x = fixture();
  x.bills = x.bills.slice(-4);
  expect(signal(x).state).toBe('limited');
  x.bills.forEach((b) => {
    b.status = 'paid';
    b.paid_at = '2026-12-04T12:00:00Z';
  });
  expect(signal(x).state).toBe('covered');
  x.bills = x.bills.slice(1, 3);
  expect(signal(x).state).toBe('incomplete');
  x.bills = [];
  expect(signal(x).state).toBe('empty');
});
it('restricts reads to the demo and isolates failures', async () => {
  expect(await collectionReview('other', fixture().at, [])).toBeUndefined();
  expect(
    await collectionReview(
      '00000000-0000-0000-0000-000000000000',
      fixture().at,
      [],
    ),
  ).toEqual({ state: 'unavailable' });
});

it('replays the demo at fixed Chilean cutoff times, excluding backfilled cycles', () => {
  const periods = [
    [
      '2025-12',
      686200,
      '2026-01-05',
      '2025-12-28T12:00:00.000Z',
      '2026-01-04T14:00:00.000Z',
    ],
    [
      '2026-01',
      665800,
      '2026-02-05',
      '2026-01-28T12:00:00.000Z',
      '2026-02-04T14:00:00.000Z',
    ],
    [
      '2026-02',
      655600,
      '2026-03-05',
      '2026-02-28T12:00:00.000Z',
      '2026-03-04T14:00:00.000Z',
    ],
    [
      '2026-03',
      692400,
      '2026-04-05',
      '2026-03-28T12:00:00.000Z',
      '2026-04-04T14:00:00.000Z',
    ],
    [
      '2026-04',
      688000,
      '2026-05-05',
      '2026-04-28T12:00:00.000Z',
      '2026-05-04T14:00:00.000Z',
    ],
    [
      '2026-05',
      714800,
      '2026-06-05',
      '2026-05-28T12:00:00.000Z',
      '2026-06-04T14:00:00.000Z',
    ],
    [
      '2026-06',
      742600,
      '2026-07-05',
      '2026-06-28T12:00:00.000Z',
      '2026-07-04T14:00:00.000Z',
    ],
    [
      '2026-07',
      788000,
      '2026-08-05',
      '2026-07-28T12:00:00.000Z',
      '2026-08-04T14:00:00.000Z',
    ],
    [
      '2026-08',
      718200,
      '2026-09-05',
      '2026-08-28T12:00:00.000Z',
      '2026-09-04T14:00:00.000Z',
    ],
    [
      '2026-09',
      710400,
      '2026-10-05',
      '2026-09-28T12:00:00.000Z',
      '2026-10-04T14:00:00.000Z',
    ],
    [
      '2026-10',
      696000,
      '2026-11-05',
      '2026-11-22T14:16:09.047Z',
      '2026-11-22T14:17:46.400Z',
    ],
    ['2026-11', 787400, '2026-12-05', '2026-11-22T14:16:12.561Z', null],
  ] as const;
  const bills = periods.flatMap(
    ([month, total, due_date, created_at, paid_at]) =>
      Array.from({ length: 4 }, (_, i) => ({
        id: month + i,
        month,
        amount: total / 4,
        due_date,
        created_at,
        paid_at,
        status: paid_at ? 'paid' : 'pending',
      })),
  );
  const states: string[] = [];
  for (const [, , due] of periods) {
    const at = new Date(Date.parse(due + 'T22:00Z') - 86400000).toISOString();
    const result = signal({ at, bills, payments: [], reports: [], bank: [] });
    states.push(
      'due' in result && result.due === due && !result.replay
        ? result.state
        : 'unobserved',
    );
  }
  expect(states).toEqual([...Array(10).fill('covered'), 'unobserved', 'lag']);
  for (const at of [
    '2026-11-22T16:00Z',
    '2026-11-28T12:00Z',
    '2026-12-04T12:00Z',
  ]) {
    expect(
      signal({ at, bills, payments: [], reports: [], bank: [] }),
    ).toMatchObject({ state: 'rise', change: 13.1, replay: false });
  }
});

it('keeps a price rise as context before the usual payment window', () => {
  const x = fixture();
  x.at = '2026-11-27T18:00:00Z';
  x.bills.slice(-4).forEach((b) => (b.amount = 130000));
  expect(signal(x)).toMatchObject({ assessment: { level: 'low', rise: true } });
  expect(describeCollection(signal(x))).toContain('Por sí sola');
});
it('distinguishes no collection, broad gaps and one charge after the usual cutoff', () => {
  const x = fixture();
  expect(signal(x)).toMatchObject({
    assessment: { level: 'high', scope: 'none' },
  });
  for (const b of x.bills.slice(-4, -2))
    Object.assign(b, { paid_at: x.at, status: 'paid' });
  expect(signal(x)).toMatchObject({ assessment: { scope: 'broad' } });
  Object.assign(x.bills.at(-2)!, { paid_at: x.at, status: 'paid' });
  expect(signal(x)).toMatchObject({
    assessment: { level: 'medium', scope: 'isolated' },
  });
});
it('adjusts to historical dispersion and checks the prior day before escalating', () => {
  const x = fixture();
  for (const b of x.bills.slice(0, 8)) b.paid_at = null;
  expect(signal(x)).toMatchObject({ assessment: { level: 'low', spread: 50 } });
  const y = fixture();
  y.bills
    .slice(0, 16)
    .forEach((b) => (b.paid_at = b.paid_at!.replace('-04T', '-01T')));
  Object.assign(y.bills.at(-1)!, {
    status: 'paid',
    paid_at: '2026-12-01T16:00:00Z',
  });
  y.at = '2026-12-01T18:00:00Z';
  expect(signal(y)).toMatchObject({
    assessment: { level: 'low', persistent: false },
  });
  y.at = '2026-12-02T18:00:00Z';
  expect(signal(y)).toMatchObject({
    assessment: { level: 'high', persistent: true },
  });
});
it('retains a parallel alert on unrelated deposits without crediting them', () => {
  const x = fixture();
  x.bank.push({ amount: 400000, txn_date: '2026-12-04', status: 'pending' });
  expect(signal(x)).toMatchObject({
    outstanding: 400000,
    assessment: { level: 'medium', reconcile: true },
  });
  expect(describeCollection(signal(x))).toContain('Conciliación pendiente');
});
it('caps unverified amounts per charge and keeps material uncovered gaps visible', () => {
  const x = fixture();
  x.bills
    .slice(0, 16)
    .forEach((b) => (b.paid_at = b.paid_at!.replace('-04T', '-01T')));
  x.reports = x.bills.slice(-4).map((b) => ({
    expense_id: b.id,
    created_at: '2026-12-01T10:00:00Z',
    reviewed_at: null,
    status: 'pending',
    amount: 1000,
  }));
  expect(signal(x)).toMatchObject({
    assessment: { level: 'medium', reconcile: true },
  });
  for (const r of x.reports) r.amount = 100000;
  expect(signal(x)).toMatchObject({
    outstanding: 400000,
    assessment: { level: 'low', reconcile: true },
  });
});
it('notices abnormal partial payments even without a large cash gap', () => {
  const x = fixture();
  x.payments = x.bills.slice(-4).map((b) => ({
    expense_id: b.id,
    amount: 95000,
    paid_at: '2026-12-04',
    created_at: x.at,
  }));
  expect(signal(x)).toMatchObject({
    percent: 95,
    assessment: { level: 'medium', partial: true, unusualPartial: true },
  });
  x.bills = x.bills.slice(-8);
  expect(signal(x)).toMatchObject({ assessment: { level: 'unknown' } });
});
it('labels historical levels without calling for action today', () => {
  const x = fixture();
  x.at = '2026-12-10T15:00:00Z';
  const message = describeCollection(signal(x));
  expect(message).toContain('Alto (histórico)');
  expect(message).not.toContain('Revisa hoy');
});

it('watches a silent ledger and escalates on the eve unless payments start', () => {
  const x = fixture();
  for (const b of x.bills.slice(0, 16))
    b.paid_at = b.paid_at!.replace('-04T', '-01T');
  x.at = '2026-12-02T18:00:00Z';
  expect(signal(x)).toMatchObject({
    state: 'lag',
    assessment: { level: 'high', earlySilence: true },
  });
  x.bills[0].paid_at = '2026-08-04T14:00:00Z';
  x.at = '2026-12-03T18:00:00Z';
  expect(signal(x)).toMatchObject({
    state: 'watch',
    assessment: { level: 'watch', persistent: true },
  });
  expect(describeCollection(signal(x))).toContain('En observación');
  x.at = '2026-12-04T18:00:00Z';
  expect(signal(x)).toMatchObject({ assessment: { level: 'high' } });
  Object.assign(x.bills.at(-1)!, { paid_at: x.at, status: 'paid' });
  expect(signal(x)).toMatchObject({ state: 'watch', percent: 25 });
  x.at = '2026-12-05T18:00:00Z';
  expect(signal(x)).toMatchObject({
    state: 'lag',
    assessment: { level: 'high' },
  });
});
it('counts a small outstanding charge despite one atypical prior period', () => {
  const x = fixture();
  x.bills[0].paid_at = null;
  x.bills.at(-1)!.amount = 1000;
  for (const b of x.bills.slice(-4, -1))
    Object.assign(b, { paid_at: x.at, status: 'paid' });
  expect(signal(x)).toMatchObject({
    state: 'lag',
    assessment: { level: 'medium', smallGap: true, scope: 'isolated' },
  });
  x.bank.push({ status: 'pending', amount: 1000, txn_date: '2026-12-04' });
  expect(signal(x)).toMatchObject({
    state: 'reconcile',
    assessment: { smallGap: false, level: 'low' },
  });
  x.bank = [];
  x.bills[4].paid_at = null;
  expect(signal(x)).toMatchObject({
    assessment: { smallGap: false, level: 'low' },
  });
});

it('compares repeated unit payments privately and ignores ambiguous history', () => {
  const x = fixture();
  x.bills.forEach((b, i) => {
    b.unit_id = 'private-unit-' + (i % 4);
    if (i < 16 && i % 4 === 3) b.paid_at = b.paid_at!.replace('-04T', '-01T');
    if (i < 16 && i % 4 === 0) b.paid_at = null;
  });
  for (const b of x.bills.slice(-4, -1))
    Object.assign(b, { status: 'paid', paid_at: x.at });
  const result = signal(x);
  expect(result).toMatchObject({
    assessment: { level: 'medium', unitDelay: true, smallGap: false },
  });
  expect(JSON.stringify(result)).not.toContain('private-unit-');
  x.bank.push({ status: 'pending', txn_date: '2026-12-04', amount: 100000 });
  expect(signal(x)).toMatchObject({
    state: 'reconcile',
    assessment: { unitDelay: false },
  });
  x.bank = [];
  x.bills[0].unit_id = x.bills[3].unit_id;
  expect(signal(x)).toMatchObject({
    assessment: { unitDelay: false, level: 'low' },
  });
});
