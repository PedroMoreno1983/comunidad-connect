import { createHash } from 'node:crypto';
import type { ControlItem } from '@/lib/types';

export function item(
  kind: ControlItem['kind'],
  ref: string,
  title: string,
  detail: string,
  deadline: string | null = null,
): ControlItem {
  const id = createHash('sha256')
    .update(JSON.stringify([kind, ref, title, detail, deadline]))
    .digest('hex');
  return { id, kind, ref, title, detail, deadline };
}
export function validDate(day: string) {
  return (
    /^20\d\d-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().startsWith(day)
  );
}
export function due(text: string) {
  const m = text.match(/\b(\d{1,2}) de ([a-z]+) de(l)? (20\d\d)\b/i);
  if (!m) return null;
  const month =
    'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'
      .split(' ')
      .indexOf(m[2].toLowerCase()) + 1;
  const day =
    m[4] + '-' + String(month).padStart(2, '0') + '-' + m[1].padStart(2, '0');
  if (!validDate(day)) return null;
  return /antes del?\s*$/i.test(text.slice(0, m.index))
    ? new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10)
    : day;
}
export function commitments(ref: string, content: string, signed: boolean) {
  const lines = content
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const items: ControlItem[] = [];
  let section = false;
  for (const line of lines) {
    if (/^(?:\d+[.)]\s*)?(?:acuerdos|compromisos|resoluciones)\b/i.test(line))
      section = true;
    if (/^(?:firmas|asistentes|cierre|otros asuntos)\b/i.test(line))
      section = false;
    if (
      !(section && /^(?:\d+[.)]|[-•])\s*/.test(line)) &&
      !/^(?:se acuerda|se resuelve|acuerdo \d+)\b/i.test(line)
    )
      continue;
    items.push(
      item(
        'agreement',
        ref,
        signed
          ? 'Acta firmada · revisar compromiso'
          : 'Borrador · validar antes de actuar',
        line,
        due(line),
      ),
    );
  }
  return items;
}

type Expense = {
  id: string;
  month: string;
  label: string;
  amount: number;
  provider: string | null;
  document_url: string | null;
  document_sha256: string | null;
  pdf: { folio: string; amount: number | null } | null;
};
export function audit(rows: Expense[]) {
  const issues: ControlItem[] = [];
  const seen = new Map<string, string>();
  const monthly = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const ref =
      r.month +
      ' · ' +
      r.label +
      ' · ' +
      (r.provider || 'Sin proveedor') +
      ' · ' +
      r.id;
    const warn = (title: string, detail: string) =>
      issues.push(item('finance', ref, title, detail));
    const provider = r.provider?.trim().toLowerCase();
    const key = provider + '|' + r.label.trim().toLowerCase();
    if (provider) {
      const group = monthly.get(key) ?? new Map<string, number>();
      group.set(r.month, (group.get(r.month) || 0) + r.amount);
      monthly.set(key, group);
    }
    const amount = '$' + r.amount.toLocaleString('es-CL');
    if (!r.document_url)
      warn(
        'Sin respaldo adjunto',
        amount + ' registrado. Revisar si corresponde adjuntar documento.',
      );
    else if (!r.pdf || r.pdf.amount === null)
      warn(
        'Documento sin verificar',
        amount + ' registrado. Revisar archivo, folio y total.',
      );
    else if (r.pdf.amount !== r.amount)
      warn(
        'Diferencia de monto',
        r.pdf.folio +
          ' · PDF $' +
          r.pdf.amount.toLocaleString('es-CL') +
          ' · registro ' +
          amount,
      );
    const keys = [
      r.document_sha256,
      provider && r.pdf ? provider + '|' + r.pdf.folio : null,
    ].filter((k): k is string => !!k);
    const other = keys.map((k) => seen.get(k)).find(Boolean);
    if (other)
      warn(
        'Posible duplicado',
        'Coincidencia de archivo o proveedor y folio con ' + other,
      );
    for (const k of keys) seen.set(k, ref);
  }
  for (const [key, months] of monthly) {
    const entries = [...months].sort();
    for (let i = 1; i < entries.length; i++) {
      const [prev, a] = entries[i - 1],
        [month, b] = entries[i];
      if (
        a > 0 &&
        b >= a * 1.2 &&
        Date.parse(month.slice(0, 7) + '-01') -
          Date.parse(prev.slice(0, 7) + '-01') <=
          31 * 86400000
      )
        issues.push(
          item(
            'finance',
            key + ' · ' + prev + ' → ' + month,
            'Alza mensual ≥ 20%',
            'Total del concepto de $' +
              a.toLocaleString('es-CL') +
              ' a $' +
              b.toLocaleString('es-CL') +
              '. Verificar volumen y tarifa.',
          ),
        );
    }
  }
  return issues;
}
