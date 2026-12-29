import 'server-only';
import { cycle, cycleEnabled } from './cycle';
import { createHash } from 'node:crypto';
import { getSupabaseAdmin as db } from '@/lib/supabase/supabaseAdmin';
import { getUnitStatement } from '@/lib/finance/collectionService';
import { todayInChile } from '@/lib/finance/chileDates';
import type {
  ControlBoard,
  ControlOverview,
  ControlDocument,
} from '@/lib/types';
import { forecast, readFields, validContract, rank } from './assuranceRules';
import { extractPdfText } from './pdfText';
import { monitor } from './controlProgress';

export async function outlook(
  c: string,
  day: string,
  rows: { month: string; amount: number }[],
) {
  const units = await db()
    .from('units')
    .select('id', { count: 'exact' })
    .eq('community_id', c);
  if (units.error || units.count !== units.data?.length)
    throw Error('Units incomplete');
  const charges = [];
  for (let k = 0; k < units.data.length; k += 5) {
    const batch = await Promise.all(
      units.data.slice(k, k + 5).map((u) => getUnitStatement(c, u.id)),
    );
    for (const s of batch)
      charges.push(...s.chargeBalances.filter((x) => x.kind === 'gasto_comun'));
  }
  if (!cycleEnabled(c)) return forecast(day, rows, charges);
  // The document scan includes the current month. Complete the closed year
  // separately so older expenses do not generate additional document alerts.
  const start = new Date(day.slice(0,7)+'-01T00:00:00Z');
  start.setUTCMonth(start.getUTCMonth()-12);
  const month = start.toISOString().slice(0,7);
  const oldest = await db().from('community_expenses').select('month,amount',{count:'exact'})
    .eq('community_id',c).eq('month',month);
  if(oldest.error || oldest.count!==oldest.data?.length) throw Error('Incomplete forecast history');
  const history = rows.filter(x=>x.month>month).concat(oldest.data.map(x=>({month:x.month,amount:Number(x.amount)})));
  return forecast(day, history, charges, true, true);
}
export async function documents(c: string): Promise<ControlDocument[]> {
  const r = await db()
    .from('coco_control_documents')
    .select('kind,reference,digest,content', { count: 'exact' })
    .eq('community_id', c);
  if (r.error || r.count !== r.data.length) throw Error('Incomplete documents');
  return r.data;
}
export async function upload(
  c: string,
  actor: string,
  files: FormDataEntryValue[],
) {
  if (!files.length || files.length > 4) return false;
  const rows = [];
  for (const file of files) {
    if (typeof file === 'string' || file.size > 900000 || !file.size)
      return false;
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The PDF reader can transfer the buffer and detach it during extraction.
    const digest = createHash('sha256').update(bytes).digest('hex');
    const parsed = await extractPdfText(bytes).catch(() => null);
    if (!parsed || parsed.pageCount !== 1 || parsed.text.length > 1600)
      return false;
    const fields = readFields(parsed.text);
    const kind = fields?.get('TIPO'),
      reference = fields?.get('REFERENCIA');
    if (
      !fields ||
      !kind ||
      !reference ||
      reference.length > 140 ||
      !fields.get('PROVEEDOR')
    )
      return false;
    const required =
      kind === 'CONTRATO'
        ? ['CONCEPTO', 'INICIO', 'FIN', 'TOPE']
        : ['OFERTA', 'TOTAL', 'ESTADO'];
    if (
      !['CONTRATO', 'FACTURA', 'APROBACION', 'RECEPCION'].includes(kind) ||
      fields.size !== required.length + 3 ||
      !required.every((k) => fields.get(k))
    )
      return false;
    rows.push({
      community_id: c,
      actor,
      kind,
      reference,
      content: parsed.text,
      digest,
    });
  }
  const result = await db()
    .from('coco_control_documents')
    .upsert(rows, {
      onConflict: 'community_id,digest',
      ignoreDuplicates: true,
    });
  return !result.error;
}
export async function assurance(c: string, actor: string, b: ControlBoard) {
  const now = new Date().toISOString();
  const [access, attempts, docs, contracts] = await Promise.all([
    db()
      .from('coco_control_access')
      .select('community_id')
      .eq('actor', actor)
      .is('revoked_at', null)
      .gt('valid_until', now),
    db()
      .from('coco_control_attempts')
      .select('origin,started,outcome,step')
      .eq('community_id', c)
      .order('started', { ascending: false })
      .limit(12),
    documents(c),
    db().from('coco_control_contracts').select('*').eq('community_id', c),
  ]);
  if (access.error || attempts.error || contracts.error)
    throw Error('Incomplete assurance');
  const ids = [
    ...new Set([c, ...access.data.map((x) => String(x.community_id))]),
  ];
  const names = await db().from('communities').select('id,name').in('id', ids);
  if (names.error) throw names.error;
  const portfolio: ControlOverview[] = [];
  for (const site of names.data) {
    const own = site.id === c;
    const v = own
      ? null
      : await db()
          .from('coco_control_runs')
          .select('day,checks')
          .eq('community_id', site.id)
          .not('finished', 'is', null)
          .order('day', { ascending: false })
          .limit(1)
          .maybeSingle();
    if (v?.error) throw v.error;
    const status = own ? monitor(b) : v?.data?.checks;
    const day = own ? b.day : v?.data?.day;
    portfolio.push({
      name: site.name,
      day: day || 'Sin revisión',
      pending: day !== todayInChile(),
      issues: status?.issues || 0,
      overdue: status?.overdue || 0,
      gap: own
        ? (b.report.extra?.forecast?.scenarios[0].net ?? null)
        : (status?.net ?? null),
    });
  }
  b.assurance = {
    ...(cycleEnabled(c) ? {cycle: cycle(b,docs)} : {}),
    portfolio: rank(portfolio),
    forecast: b.report.extra?.forecast ?? null,
    attempts: attempts.data,
    documents: docs.map((d) => d.kind + ' · ' + d.reference),
    contracts: contracts.data.map(
      (x) =>
        x.reference +
        ' · ' +
        (validContract(x, docs)
          ? 'PDF coincidente'
          : 'Revisar PDF o condiciones'),
    ),
  };
  return b;
}
