import 'server-only';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { todayInChile } from '@/lib/finance/chileDates';
import type { ControlBoard, ControlEvent, ControlItem } from '@/lib/types';
import { audit, commitments, validDate } from './controlRules';
import { inspect } from './documentCrossCheck';

const db = getSupabaseAdmin;
export async function enabled(c: string) {
  const r = await db()
    .from('coco_control_sites')
    .select('community_id')
    .eq('community_id', c)
    .maybeSingle();
  if (r.error) throw r.error;
  return !!r.data;
}
function full<T>(result: {
  data: T[] | null;
  count: number | null;
  error: unknown;
}) {
  if (result.error || !result.data || result.count !== result.data.length)
    throw Error('Incomplete control data');
  return result.data;
}
export async function scan(c: string) {
  const checked_at = new Date().toISOString(),
    day = todayInChile(new Date(checked_at));
  const start = new Date(day.slice(0, 7) + '-01');
  start.setUTCMonth(start.getUTCMonth() - 11);
  const from = start.toISOString().slice(0, 7);
  const expenses = full(
    await db()
      .from('community_expenses')
      .select(
        'id,month,provider,label,amount,document_url,document_sha256,notes',
        { count: 'exact' },
      )
      .eq('community_id', c)
      .gte('month', from)
      .lte('month', day.slice(0, 7))
      .order('month')
      .order('id')
      .limit(1000),
  );
  const meetings = full(
    await db()
      .from('assemblies')
      .select('id,scheduled_at', { count: 'exact' })
      .eq('community_id', c)
      .limit(1000),
  );
  const minutes = full(
    await db()
      .from('assembly_minutes')
      .select('id,assembly_id,content,status,signed_at', { count: 'exact' })
      .eq('community_id', c)
      .limit(1000),
  );
  const agreements = minutes.flatMap((m) => {
    const meeting = meetings.find((a) => a.id === m.assembly_id);
    if (!meeting) throw Error('Missing meeting');
    return commitments(
      todayInChile(new Date(meeting.scheduled_at)) + ' · ' + m.id,
      String(m.content || ''),
      m.status === 'signed' && !!m.signed_at,
    );
  });
  const rows = [];
  for (let i = 0; i < expenses.length; i += 3) {
    rows.push(
      ...(await Promise.all(
        expenses
          .slice(i, i + 3)
          .map(async (e) => ({
            ...e,
            amount: Number(e.amount),
            pdf: e.document_url ? await inspect(c, e) : null,
          })),
      )),
    );
  }
  const items = [...audit(rows), ...agreements];
  const report = {
    items: [...new Map(items.map((x) => [x.id, x])).values()],
    expenses: rows.length,
    minutes: minutes.length,
    from,
    verified: rows.filter((r) => r.pdf?.amount === r.amount).length,
    total: rows.reduce((n, r) => n + r.amount, 0),
  };
  const result = await db()
    .from('coco_control_reports')
    .upsert(
      { community_id: c, day, checked_at, report },
      { onConflict: 'community_id,day' },
    );
  if (result.error) throw result.error;
}
export async function board(c: string): Promise<ControlBoard | null> {
  const latest = await db()
    .from('coco_control_reports')
    .select('day,checked_at,report')
    .eq('community_id', c)
    .order('day', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw latest.error;
  if (!latest.data) return null;
  const history: ControlEvent[] = full(
    await db()
      .from('coco_control_events')
      .select('item,revision,source,state,note,deadline,created_at,actor', {
        count: 'exact',
      })
      .eq('community_id', c)
      .order('created_at', { ascending: false })
      .limit(1000),
  );
  // A corrected invoice or revised draft must not silently close an open case.
  const items: ControlItem[] = latest.data.report.items;
  const seen = new Set(items.map(i => i.id));
  for (const h of history) {
    if (seen.has(h.item)) continue;
    seen.add(h.item);
    if (h.state === 'active') items.push({
      ...h.source, title: 'Fuente modificada o fuera de período · revisar cierre',
    });
  }
  return { ...latest.data, today: todayInChile(), history };
}
export async function decide(
  c: string,
  actor: string,
  input: Record<string, unknown>,
) {
  const b = await board(c);
  const source: ControlItem | undefined = b?.report.items.find(
    (x) => x.id === input.id,
  );
  const prev = b?.history.find((e) => e.item === input.id);
  const { note, state, deadline } = input;
  if (
    !source ||
    b?.day !== todayInChile() ||
    input.revision !== (prev?.revision ?? 0) ||
    typeof note !== 'string' ||
    note.trim().length < 5 ||
    note.length > 600 ||
    !(
      state === 'active' ||
      state === 'dismissed' ||
      (state === 'closed' && prev?.state === 'active')
    ) ||
    (deadline !== null &&
      (typeof deadline !== 'string' || !validDate(deadline))) ||
    (state === 'active' && !deadline)
  )
    return false;
  const r = await db()
    .from('coco_control_events')
    .insert({
      community_id: c,
      actor,
      item: source.id,
      source,
      revision: Number(input.revision) + 1,
      state,
      note: note.trim(),
      deadline,
    });
  if (r.error?.code === '23505') return false;
  if (r.error) throw r.error;
  return true;
}
export async function summarize(c: string, aggregate: boolean) {
  if (!(await enabled(c))) return null;
  const b = await board(c);
  if (!b)
    return 'Aún no hay revisión. Abre el Centro de control en Agent Center.';
  const { expenses, verified, minutes, items } = b.report;
  const lines = [
    'Revisión del ' +
      b.day +
      ' · ' +
      verified +
      ' de ' +
      expenses +
      ' egresos con total comprobado · ' +
      minutes +
      ' actas · ' +
      b.history.length +
      ' decisiones.',
  ];
  if (!aggregate) {
    for (const i of items.slice(0, 30)) {
      const e = b.history.find((h) => h.item === i.id);
      lines.push(
        [
          i.title,
          i.detail,
          i.ref,
          e
            ? {
                active: 'En seguimiento',
                dismissed: 'Descartado',
                closed: 'Cerrado',
              }[e.state]
            : 'Por validar',
          e?.deadline ?? i.deadline,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    }
    for (const e of b.history.slice(0, 10))
      lines.push(
        e.created_at.slice(0, 10) + ' · ' + e.source.title + ' · ' + e.note,
      );
    lines.push(
      'Ver el detalle y las fuentes en [Centro de control](/agent-center).',
    );
  }
  return lines.join('\n\n');
}
