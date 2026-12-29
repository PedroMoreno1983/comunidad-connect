import 'server-only';
import {collectionReview} from './collectionReview';
import {describeCollection} from './collectionSignal';
import { cycle, cycleEnabled, invoiceUsed, scoreReceipts } from './cycle';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { todayInChile } from '@/lib/finance/chileDates';
import type { ControlBoard, ControlEvent, ControlItem } from '@/lib/types';
import { audit, commitments, validDate } from './controlRules';
import { inspect } from './documentCrossCheck';
import { interpret } from './supervision';
import { documents, outlook } from './assurance';
import { validateClose } from './assuranceRules';
import { inspectSources, comparable, proof, monitor } from './supervisionRules';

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
  const texts = minutes.map((m) => {
    const meeting = meetings.find((a) => a.id === m.assembly_id);
    if (!meeting) throw Error('Missing meeting');
    return {
      ref: todayInChile(new Date(meeting.scheduled_at)) + ' · ' + m.id,
      content: String(m.content || ''),
      signed: m.status === 'signed' && !!m.signed_at,
    };
  });
  const agreements = texts.flatMap((t) =>
    commitments(t.ref, t.content, t.signed),
  );
  const meaning = interpret(agreements, texts);
  const [contracts, bank, samples, payments] = await Promise.all([
    db()
      .from('coco_control_contracts')
      .select('*', { count: 'exact' })
      .eq('community_id', c),
    db()
      .from('bank_transactions')
      .select('id,amount,status,txn_date,matched_payment_id', {
        count: 'exact',
      })
      .eq('community_id', c)
      .gte('txn_date', from + '-01')
      .lte('txn_date', day),
    db()
      .from('coco_control_samples')
      .select('*', { count: 'exact' })
      .eq('community_id', c),
    db()
      .from('unit_payments')
      .select('id,amount', { count: 'exact' })
      .eq('community_id', c),
  ]);
  const rows = [];
  for (let i = 0; i < expenses.length; i += 3) {
    rows.push(
      ...(await Promise.all(
        expenses.slice(i, i + 3).map(async (e) => ({
          ...e,
          amount: Number(e.amount),
          pdf: e.document_url ? await inspect(c, e) : null,
        })),
      )),
    );
  }
  const { issues, suppliers, matched } = inspectSources(
    day,
    full(contracts),
    rows,
    [
      ...full(bank),
      ...full(samples).map((t) => ({ ...t, sample: true, id: t.reference })),
    ],
    full(payments),
  );
  const extra = {
    ...(cycleEnabled(c)?{collection:await collectionReview(c,checked_at,full(bank))}:{}),
    forecast: await outlook(c, day, rows),
    ...(await meaning),
    suppliers,
    matched,
    bank: bank.count!,
    sample: samples.count!,
    contracts: contracts.count!,
  };
  const items = [...audit(rows), ...agreements, ...issues];
  const report = {
    extra: cycleEnabled(c) ? {...extra,score:scoreReceipts(rows,items)} : extra,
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
      .select(
        'item,revision,source,state,note,deadline,created_at,actor,evidence',
        {
          count: 'exact',
        },
      )
      .eq('community_id', c)
      .order('created_at', { ascending: false })
      .limit(1000),
  );
  // A corrected invoice or revised draft must not silently close an open case.
  const items: ControlItem[] = latest.data.report.items;
  const seen = new Set(items.map((i) => i.id));
  for (const h of history) {
    if (seen.has(h.item)) continue;
    seen.add(h.item);
    if (h.state === 'active')
      items.push({
        ...h.source,
        title: 'Fuente modificada o fuera de período · revisar cierre',
      });
  }
  const offers = full(
    await db()
      .from('coco_control_offers')
      .select('*', { count: 'exact' })
      .eq('community_id', c)
      .order('created_at')
      .order('id'),
  );
  const run = await db()
    .from('coco_control_runs')
    .select('finished,origin,checks')
    .eq('community_id', c)
    .not('finished', 'is', null)
    .order('day', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (run.error) throw run.error;
  const b: ControlBoard = {
    ...latest.data,
    today: todayInChile(),
    history,
    offers,
    run: run.data || undefined,
  };
  const suppliers = b.report.extra?.suppliers;
  if (suppliers)
    for (const o of offers) {
      let s = suppliers.find(
        (x) => x.name.toLowerCase() === o.provider.toLowerCase(),
      );
      if (!s) {
        s = {
          name: o.provider,
          total: 0,
          expenses: [],
          contracts: [],
          offers: [],
        };
        suppliers.push(s);
      }
      s.offers.push(
        o.reference +
          ' · $' +
          (o.price + o.installation).toLocaleString('es-CL') +
          ' · ' +
          o.warranty +
          ' meses · hasta ' +
          o.expires,
      );
    }
  return b;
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
  const count = b.report.extra?.insights[source.id]?.count || 0;
  const evidence =
    state === 'closed' && count
      ? proof(input, comparable(b.offers || [], source.id, b.today), count)
      : null;
  if (
    state === 'closed' &&
    ((count && !evidence) || source.title.startsWith('Fuente modificada'))
  )
    return false;
  if (evidence) {
    const verified = validateClose(evidence, await documents(c));
    if (!verified) return false;
    evidence.verified = verified;
    if (cycleEnabled(c) && invoiceUsed(b, evidence)) return false;
  }
  const r = await db()
    .from('coco_control_events')
    .insert({
      evidence,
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
  const signal = b.report.extra?.collection;
  if(signal && !aggregate && cycleEnabled(c)) lines.push('Recaudación · '+(b.day===b.today?describeCollection(signal):'Informe anterior. Actualiza antes de evaluar la recaudación.'));
  const projection = b.report.extra?.forecast;
  if (projection?.selection) {
    lines.push('Selección por horizonte con '+projection.selection.months+' períodos. Saldos actuales, estimación orientativa. El error de selección no garantiza resultados futuros.');
    const quarter=projection.selection.points[2]?.quarter;
    if(quarter) lines.push('Simulación trimestral si no se recauda el mes de mayor cobro previsto, flujo CLP '+quarter.missedCycle+'. No es el pronóstico base. Meses con deuda en la muestra '+quarter.debtMonths+'. Mayor error absoluto trimestral CLP '+(quarter.worstError??'sin datos')+'.');
    for (const p of projection.selection.points) lines.push(p.month+' · '+p.model+' · comparaciones '+p.folds+' · error absoluto medio CLP '+(p.mae??'sin datos')+' · promedio simple CLP '+(p.reference??'sin datos'));
  }
  if (projection)
    lines.push(
      'Proyección orientativa del próximo ciclo a partir de ' +
        (projection.selection?.months ?? projection.months) +
        ' períodos. ' +
        projection.scenarios
          .map(
            (x) =>
              x.name +
              ' · saldo operativo $' +
              x.net.toLocaleString('es-CL') +
              ' · impago estimado ' +
              x.percent +
              '%',
          )
          .join(' / '),
    );
  if (!aggregate) {
    const extra = b.report.extra;
    const status = monitor(b);
    if (cycleEnabled(c)) {
      const {quality:q, paths, horizon} = cycle(b, await documents(c));
      lines.push('Historial de casos · '+q.closed+' cerrados, '+q.discarded+' descartados, '+q.reopened+' reaperturas. Cierres para revisar · '+q.unconfirmed+'.');
      lines.push('Calidad documental · '+q.verified+' de '+q.expenses+' totales comprobados. Acuerdos sin acción o responsable · '+q.missingActions+'.');
      for (const p of paths.slice(0,5)) lines.push('Seguimiento interno pendiente de aprobación · '+p.next+' · plazo '+(p.due??'sin fecha'));
      for (const m of horizon) lines.push(m.month+' · flujo acumulado estimado en CLP sin caja inicial, base '+m.base+', estrés '+m.stress+', mejor cobranza '+m.better+'.');
    }
    if (extra) {
      lines.push(
        'Contratos ' +
          extra.contracts +
          ' · movimientos bancarios ' +
          extra.bank +
          ' · simulaciones ' +
          extra.sample +
          ' · coincidencias ' +
          extra.matched +
          ' · vencidos ' +
          status.overdue +
          ' · listos para comité ' +
          status.ready,
      );
      for (const s of extra.suppliers.slice(0, 15))
        lines.push(
          [s.name, ...s.contracts, ...s.expenses, ...s.offers].join(' · '),
        );
    }
    for (const i of items.slice(0, 30)) {
      const e = b.history.find((h) => h.item === i.id);
      lines.push(
        [
          i.title,
          i.detail,
          extra?.insights[i.id]?.action,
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
