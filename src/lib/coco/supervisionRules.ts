import type {
  ControlContract,
  ControlOffer,
  ControlSupplier,
  ControlEvidence,
  ControlInsight,
} from '@/lib/types';
import { item } from './controlRules';
const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const money = (n: number) => '$' + n.toLocaleString('es-CL');
export const days = (a: string, b: string) =>
  (Date.parse(a) - Date.parse(b)) / 86400000;
export function inspectSources(
  today: string,
  contracts: ControlContract[],
  rows: {
    month: string;
    label: string;
    amount: number;
    provider: string | null;
    pdf: { folio: string } | null;
  }[],
  txns: {
    id: string;
    amount: number;
    txn_date: string;
    status: string;
    matched_payment_id: string | null;
    sample?: boolean;
  }[],
  payments: { id: string; amount: number }[],
) {
  const issues = [];
  const suppliers = new Map<string, ControlSupplier>();
  function supplier(name: string) {
    const id = key(name);
    if (!suppliers.has(id))
      suppliers.set(id, {
        name,
        total: 0,
        expenses: [],
        contracts: [],
        offers: [],
      });
    return suppliers.get(id)!;
  }
  for (const r of rows)
    if (r.provider) {
      const s = supplier(r.provider);
      s.expenses.push(
        [
          r.month,
          r.label,
          r.pdf?.folio || 'Sin folio comprobado',
          money(r.amount),
        ].join(' · '),
      );
      s.total += r.amount;
    }
  for (const c of contracts) {
    const ref = c.provider + ' · ' + c.reference;
    supplier(c.provider).contracts.push(
      [
        c.reference,
        c.concept,
        c.starts,
        c.ends,
        'Tope mensual ' + money(c.monthly_limit),
      ].join(' · '),
    );
    const left = days(c.ends, today);
    if (left <= 30)
      issues.push(
        item(
          'finance',
          ref,
          left < 0 ? 'Contrato vencido' : 'Contrato por vencer',
          c.concept + ' · Revisar vigencia al ' + c.ends,
          c.ends,
        ),
      );
    const totals = new Map<string, number>();
    for (const r of rows)
      if (
        r.provider &&
        key(r.provider) === key(c.provider) &&
        key(c.concept) === key(r.label) &&
        r.month >= c.starts.slice(0, 7) &&
        r.month <= c.ends.slice(0, 7)
      )
        totals.set(r.month, (totals.get(r.month) || 0) + r.amount);
    for (const [month, sum] of totals)
      if (sum > c.monthly_limit)
        issues.push(
          item(
            'finance',
            ref + ' · ' + month,
            'Revisar tope mensual',
            money(sum) +
              ' registrado frente a ' +
              money(c.monthly_limit) +
              ' pactado · diferencia ' +
              money(sum - c.monthly_limit),
          ),
        );
  }
  let matched = 0;
  for (const t of txns) {
    if (t.status === 'ignored') continue;
    const p = payments.find((x) => x.id === t.matched_payment_id);
    const duplicate =
      p &&
      txns.some(
        (x) =>
          x.id !== t.id &&
          x.status === 'matched' &&
          x.matched_payment_id === p.id &&
          x.sample === t.sample,
      );
    const reason =
      t.status !== 'matched'
        ? 'Movimiento sin conciliar'
        : !p
          ? 'Pago vinculado ausente'
          : duplicate
            ? 'Pago vinculado más de una vez'
            : Number(t.amount) !== Number(p.amount)
              ? 'Monto bancario diferente del pago'
              : '';
    if (reason)
      issues.push(
        item(
          'finance',
          (t.sample ? 'Simulación bancaria' : 'Cartola') +
            ' · ' +
            t.txn_date +
            ' · ' +
            t.id,
          reason,
          money(Number(t.amount)) +
            (p ? ' · pago ' + money(Number(p.amount)) : '') +
            ' · Verificar antes de conciliar.',
        ),
      );
    else matched++;
  }
  return { issues, matched, suppliers: [...suppliers.values()] };
}
export function classify(line: string): ControlInsight {
  const t = key(line);
  const q = t.match(
    /\b(una?|dos|tres|cuatro|cinco|\d+)\s+(?:cotizaciones?|presupuestos?|ofertas?)\b/,
  );
  const count = q
    ? Number(
        (
          { una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 } as Record<
            string,
            number
          >
        )[q[1]] || q[1],
      )
    : 0;
  const blocked =
    /no (?:se )?(?:acuerda|solicitar|cotizar)|se rechaza|se descarta/.test(t);
  const action = blocked
    ? 'Revisar exclusión'
    : q
      ? 'Comparar ofertas vigentes'
      : /incorporar|archivar/.test(t)
        ? 'Verificar respaldo'
        : /consumo/.test(t)
          ? 'Contrastar lecturas'
          : 'Revisión humana';
  return {
    action,
    count: blocked ? 0 : count,
    owner:
      line.match(/responsable(?: propuesto)?:\s*([^.;]+)/i)?.[1] ||
      'Por asignar',
    method: 'Reglas',
  };
}
export function proof(
  input: Record<string, unknown>,
  options: ControlOffer[],
  count: number,
): ControlEvidence | null {
  const offer = options.find((x) => x.id === input.selected);
  const { approval, receipt, invoice } = input;
  if (
    !offer ||
    options.length < count ||
    typeof approval !== 'string' ||
    typeof receipt !== 'string' ||
    typeof invoice !== 'string' ||
    [approval, receipt, invoice].some(
      (v) => v.trim().length < 4 || v.length > 150,
    ) ||
    Number(input.amount) !== offer.price + offer.installation
  )
    return null;
  return {
    selected: offer.id,
    approval,
    receipt,
    invoice,
    amount: Number(input.amount),
    offer,
  };
}
export { comparable, monitor } from './controlProgress';
