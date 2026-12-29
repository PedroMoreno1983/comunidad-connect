import type { ControlOutlook } from '@/lib/types';

const models = [
  'Promedio simple',
  'Promedio reciente',
  'Mediana',
  'Tendencia limitada',
] as const;
type History = NonNullable<ControlOutlook['series']>;
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5));
const clamp = (x: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, x));

// Estimate billing, outflows and outstanding share together. Do not extrapolate
// an expense increase as a loss when charges track expenses.
function predict(
  rows: History,
  model: (typeof models)[number],
  gap: number,
  n: number,
) {
  const sample = rows.slice(model === models[1] ? -3 : -6);
  function level(values: number[], step: number, cap: number) {
    const avg = mean(values);
    if (model === models[2]) {
      const sorted = [...values].sort((a, b) => a - b);
      return (
        (sorted[Math.floor((sorted.length - 1) / 2)] +
          sorted[Math.floor(sorted.length / 2)]) /
        2
      );
    }
    if (model !== models[3]) return avg;
    const center = (values.length - 1) / 2;
    const slope =
      values.reduce((sum, x, i) => sum + (i - center) * (x - avg), 0) /
      values.reduce((sum, _, i) => sum + (i - center) ** 2, 0);
    const bound = cap || avg * 0.05;
    return avg + (center + step) * clamp(slope, -bound, bound);
  }
  const bills = sample.map((x) => x.bill),
    costs = sample.map((x) => x.cost);
  const rates = sample.map((x) => x.debt / x.bill);
  const weighted = mean(sample.map((x) => x.debt)) / mean(bills);
  const monthly = Array.from({ length: n }, (_, i) => {
    const step = gap + i + 1;
    const bill = Math.round(level(bills, step, 0)),
      cost = Math.round(level(costs, step, 0));
    const rate = clamp(
      model === models[2] || model === models[3]
        ? level(rates, step, 0.03)
        : weighted,
      0,
      1,
    );
    return { bill, cost, rate };
  });
  const scenarios = ['Base', 'Mejor cobranza', 'Estrés'].map((name, i) => {
    const delta = [0, -0.1, 0.1][i];
    const unpaid = monthly.reduce(
      (s, x) => s + Math.round(x.bill * clamp(x.rate + delta, 0, 1)),
      0,
    );
    return {
      name,
      percent: Math.round(clamp(monthly[0].rate + delta, 0, 1) * 1000) / 10,
      unpaid,
      net: monthly.reduce((s, x) => s + x.bill - x.cost, 0) - unpaid,
    };
  });
  // Replace just one month's expected receipts with zero, without
  // charging its already expected arrears twice.
  const missedCycle =
    scenarios[0].net -
    Math.max(...monthly.map((x) => x.bill - Math.round(x.bill * x.rate)));
  return { ...monthly[0], scenarios, missedCycle };
}

// A single exceptional month should not keep distorting a whole quarter
// once the next two observations have returned to the previous range.
function recovered(rows: History) {
  const recent = rows.slice(-6);
  if (recent.length < 6) return false;
  const rates = rows.map((r) => r.debt / r.bill);
  const sorted = [...rates].sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)];
  const exceptional = rates.map((r) => r - middle);
  const margin = recent.map((r) => r.bill - r.cost);
  // Avoid confusing a spending shock or a structural deficit with arrears.
  if (
    Math.max(...margin) - Math.min(...margin) >
    mean(recent.map((r) => r.bill)) * 0.05
  )
    return false;
  return (
    exceptional.filter((d) => Math.abs(d) > 0.05).length === 1 &&
    exceptional.slice(-6, -2).some((d) => d >= 0.25)
  );
}

export function selectFlow(today: string, history: History) {
  const rows = history.slice(-12);
  if (
    rows.length < 2 ||
    rows.some(
      (r) =>
        !/^\d{4}-(0[1-9]|1[012])$/.test(r.month) ||
        ![r.bill, r.cost, r.debt].every(Number.isFinite) ||
        r.bill <= 0 ||
        r.cost <= 0 ||
        r.debt < 0 ||
        r.debt > r.bill,
    )
  )
    return;
  const gap = index(today.slice(0, 7)) - index(rows.at(-1)!.month);
  if (gap < 1 || !Number.isFinite(gap)) return;
  const contiguous =
    gap === 1 &&
    rows.every((r, i) => !i || index(r.month) - index(rows[i - 1].month) === 1);
  const choices = [1, 2, 3].map((n) => {
    // Recreate the same reporting delay at each origin. No target months in training.
    const errors = models.map(() => [] as number[]);
    if (contiguous)
      for (let end = 3; end + gap + n <= rows.length; end++) {
        const actual = rows
          .slice(end + gap, end + gap + n)
          .reduce((s, x) => s + x.bill - x.debt - x.cost, 0);
        const past = rows.slice(0, end);
        models.forEach((model, i) =>
          errors[i].push(
            Math.abs(predict(past, model, gap, n).scenarios[0].net - actual),
          ),
        );
      }
    const folds = errors[0].length;
    const scores = errors.map((e) => (folds ? mean(e) : Infinity));
    const best = scores.indexOf(Math.min(...scores));
    // Require multiple wins, not just a single unusually large loss by the baseline.
    const wins = errors[best].filter((x, k) => x < errors[0][k]).length;
    const winner =
      folds >= 3 && wins >= 2 && scores[best] < scores[0] * 0.95 ? best : 0;
    // Only use the robust fallback when it did at least as well on
    // prior windows. Never suppress a fresh or recurring deficit.
    const robust =
      winner === 0 &&
      n === 3 &&
      contiguous &&
      folds >= 3 &&
      recovered(rows) &&
      scores[2] <= scores[winner];
    const selected = robust ? 2 : winner;
    const model = models[selected],
      projection = predict(rows, model, gap, n);
    const date = new Date(today.slice(0, 7) + '-01T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + n);
    const [base, better, stress] = projection.scenarios.map((x) => x.net);
    return {
      projection,
      point: {
        month: date.toISOString().slice(0, 7),
        ...(n === 3
          ? {
              quarter: {
                missedCycle: projection.missedCycle,
                robust,
                worstError: folds ? Math.max(...errors[selected]) : null,
                debtMonths: rows.filter((x) => x.debt > 0).length,
              },
            }
          : {}),
        base,
        better,
        stress,
        model,
        folds,
        mae: folds ? Math.round(scores[selected]) : null,
        reference: folds ? Math.round(scores[0]) : null,
      },
    };
  });
  return {
    months: rows.length,
    contiguous,
    points: choices.map((x) => x.point),
    next: choices[0].projection,
  };
}
