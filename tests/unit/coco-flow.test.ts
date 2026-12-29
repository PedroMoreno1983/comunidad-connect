import { it, expect } from 'vitest';
import { selectFlow } from '@/lib/coco/flowSelection';
import { forecast } from '@/lib/coco/assuranceRules';
import { horizon } from '@/lib/coco/cycle';
const month = (i: number) =>
  new Date(Date.UTC(2024, i, 1)).toISOString().slice(0, 7);
const series = (fn: (i: number) => number[], size = 30) =>
  Array.from({ length: size }, (_, i) => {
    const [bill, cost, debt] = fn(i);
    return { month: month(i), bill, cost, debt };
  });
const cases: Record<string, (i: number) => number[]> = {
  estable: () => [800000, 750000, 30000],
  reajuste: (i) => [800000 + i * 10000, 790000 + i * 10000, 0],
  inflacion: (i) => [900000, 620000 + i * 11000, 40000],
  morosidad: (i) => [900000, 820000, 10000 + i * 9000],
  recuperacion: (i) => [900000, 820000, 320000 - i * 10000],
  invierno: (i) => [
    800000,
    700000 + (i % 12 >= 5 && i % 12 <= 7 ? 140000 : 0),
    35000,
  ],
  emergencia: (i) => [800000, 700000 + (i % 8 === 3 ? 460000 : 0), 35000],
  impago: (i) => [800000, 750000, i === 19 ? 800000 : 0],
  salto: (i) => [800000, i < 13 ? 710000 : 840000, 20000],
  volatil: (i) => [
    810000,
    720000 + ((i * 37589) % 113000),
    (i * 46117) % 159000,
  ],
  mixto: (i) => [
    850000 + i * 1700,
    720000 + i * 6100 + (i % 7 === 1 ? 52000 : 0),
    (i * 7901) % 52000,
  ],
};
for (const [name, fn] of Object.entries(cases))
  it(name + ' · rolling holdout', () => {
    const rows = series(fn);
    const totals = [0, 0, 0],
      reference = [0, 0, 0];
    for (let cut = 12; cut <= 26; cut++) {
      const history = rows.slice(0, cut);
      const result = selectFlow(month(cut) + '-28', history)!;
      const avg = forecast(
        month(cut) + '-28',
        history.map((x) => ({ ...x, amount: x.cost })),
        history.map((x) => ({
          ...x,
          amount: x.bill,
          outstandingAmount: x.debt,
          dueDate: month(1) + '-01',
        })),
      )!;
      result.points.forEach((p, j) => {
        expect(p.month).toBe(month(cut + j + 1));
        expect(p.folds).toBe(8 - j);
        expect(p.stress).toBeLessThanOrEqual(p.base);
        expect(p.better).toBeGreaterThanOrEqual(p.base);
        expect(p.mae!).toBeLessThanOrEqual(p.reference!);
        const real = rows
          .slice(cut + 1, cut + j + 2)
          .reduce((s, x) => s + x.bill - x.debt - x.cost, 0);
        totals[j] += Math.abs(real - p.base);
        reference[j] += Math.abs(real - (j + 1) * avg.scenarios[0].net);
      });
    }
    if (
      [
        'estable',
        'reajuste',
        'inflacion',
        'morosidad',
        'recuperacion',
      ].includes(name)
    )
      expect(totals).toEqual([0, 0, 0]);
    console.log('FLOW', name, ...totals, ...reference);
  });
it('chooses a slope only with evidence and rejects gaps or corrupt inputs', () => {
  const h = series(cases.inflacion, 12),
    date = month(12) + '-28';
  expect(selectFlow(date, h)!.points[0].model).toBe('Tendencia limitada');
  for (const r of [h.slice(-3), h.filter((_, i) => i !== 4), h.slice(0, -1)]) {
    expect(
      selectFlow(date, r)!.points.every(
        (p) => p.model === 'Promedio simple' && p.folds === 0,
      ),
    ).toBe(true);
  }
  expect(selectFlow(date, [])).toBeUndefined();
  expect(selectFlow(date, [...h, { ...h[0], cost: NaN }])).toBeUndefined();
  expect(
    selectFlow(
      date,
      h.map((x) => ({ ...x, debt: x.bill + 1 })),
    ),
  ).toBeUndefined();
});
it('keeps the demo projection consistent and excludes incomplete and future data', () => {
  const h = series(cases.inflacion, 14);
  const day = month(12) + '-28';
  const costs = h.map((x) => ({ ...x, amount: x.cost }));
  const charges = h.map((x, i) => ({
    ...x,
    amount: x.bill,
    outstandingAmount: x.debt,
    dueDate: month(i + 1) + '-05',
  }));
  const f = forecast(day, costs, charges, true, true)!;
  expect(f.selection?.months).toBe(12);
  expect(f.selection?.points).toEqual(selectFlow(day, h.slice(0, 12))!.points);
  expect(horizon(day, f)[0].base).toBe(f.scenarios[0].net);
  expect(forecast(day, costs, charges)?.selection).toBeUndefined();
  expect(forecast(day, costs, charges, false, true)?.selection).toBeUndefined();
  expect(
    forecast(
      day,
      costs,
      charges.map((x, i) => (i === 8 ? { ...x, dueDate: day } : x)),
      true,
      true,
    )?.selection?.contiguous,
  ).toBe(false);
});
it('replays 24 demo forecasts with the same billing lag as production', () => {
  const history = [
    { month: '2025-12', bill: 686200, cost: 686200, debt: 0 },
    { month: '2026-01', bill: 665800, cost: 665800, debt: 0 },
    { month: '2026-02', bill: 655600, cost: 655600, debt: 0 },
    { month: '2026-03', bill: 692400, cost: 692400, debt: 0 },
    { month: '2026-04', bill: 688000, cost: 688000, debt: 0 },
    { month: '2026-05', bill: 714800, cost: 714800, debt: 0 },
    { month: '2026-06', bill: 742600, cost: 742600, debt: 0 },
    { month: '2026-07', bill: 788000, cost: 788000, debt: 0 },
    { month: '2026-08', bill: 718200, cost: 718200, debt: 0 },
    { month: '2026-09', bill: 710400, cost: 710400, debt: 0 },
    { month: '2026-10', bill: 696000, cost: 696000, debt: 0 },
    { month: '2026-11', bill: 787400, cost: 787400, debt: 787400 },
  ];
  const errors = [0, 0, 0],
    legacy = [0, 0, 0],
    counts = [0, 0, 0];
  for (let cut = 2; cut < history.length - 1; cut++) {
    const past = history.slice(0, cut);
    const day = history[cut].month + '-28';
    const chosen = selectFlow(day, past)!;
    const f = forecast(
      day,
      past.map((x) => ({ ...x, amount: x.cost })),
      past.map((x) => ({
        ...x,
        amount: x.bill,
        outstandingAmount: x.debt,
        dueDate: '2026-01-05',
      })),
      true,
    )!;
    const old = horizon(day, f);
    chosen.points.forEach((p, j) => {
      if (cut + 1 + j >= history.length) return;
      const real = history
        .slice(cut + 1, cut + 2 + j)
        .reduce((s, x) => s + x.bill - x.cost - x.debt, 0);
      counts[j]++;
      errors[j] += Math.abs(real - p.base);
      legacy[j] += Math.abs(real - old[j].base);
    });
  }
  expect(counts).toEqual([9, 8, 7]);
  expect(legacy.map((x, i) => Math.round(x / counts[i]))).toEqual([
    103760, 140265, 91040,
  ]);
  expect(errors.map((x, i) => Math.round(x / counts[i]))).toEqual([
    87489, 98425, 112486,
  ]);
  const selected = selectFlow('2026-12-28', history)!;
  expect(selected.points.map((p) => p.base)).toEqual([
    -131233, -262466, -393699,
  ]);
  expect(selected.points[2].quarter).toEqual({
    missedCycle: -1002899, robust: false, worstError: 787400, debtMonths: 1,
  });
  expect(selected.points.every((p) => p.model === 'Promedio simple')).toBe(
    true,
  );
});

it('keeps both short forecasts and stress separate when a full collection was missed', () => {
  const h = series((i) => [800000, 800000, i === 8 ? 800000 : 0], 12);
  const r = selectFlow(month(12) + '-28', h)!;
  expect(r.points.map((p) => p.base)).toEqual([0, -266666, 0]);
  expect(r.points[2].quarter).toMatchObject({
    robust: true,
    missedCycle: -800000,
    debtMonths: 1,
  });
  expect(r.points.slice(0, 2).every((p) => !p.quarter)).toBe(true);
});
it.each([[11], [10], [2, 8], [7, 9], [8, 9, 10, 11]])(
  'does not dismiss late or repeated arrears %j',
  (...months) => {
    const h = series(
      (i) => [800000, 800000, months.includes(i) ? 800000 : 0],
      12,
    );
    const r = selectFlow(month(12) + '-28', h)!;
    expect(r.points[2].quarter?.robust).toBe(false);
  },
);
it('does not discard expense shocks and does not double-count lost receipts', () => {
  const h = series((i) => [800000, i === 8 ? 1400000 : 800000, 200000], 12);
  const p = selectFlow(month(12) + '-28', h)!.points[2];
  expect(p.quarter?.robust).toBe(false);
  expect(p.quarter?.missedCycle).toBe(p.base - 600000);
});
it('does not claim a first default was predictable or change prior predictions', () => {
  const h = series(() => [800000, 800000, 0], 12);
  const p = selectFlow(month(12) + '-28', h)!.points[2];
  expect(p.base).toBe(0);
  expect(p.quarter).toMatchObject({
    missedCycle: -800000,
    worstError: 0,
    debtMonths: 0,
  });
});
