import 'server-only';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import type { CollectionInput, CollectionSignal } from '@/lib/types';
import { collectionSignal } from './collectionSignal';
import { todayInChile } from '@/lib/finance/chileDates';
import { cycleEnabled } from './cycle';

export async function collectionReview(
  c: string,
  at: string,
  bank: CollectionInput['bank'],
): Promise<CollectionSignal | undefined> {
  if (!cycleEnabled(c)) return;
  try {
    const db = getSupabaseAdmin();
    const start = new Date(todayInChile(new Date(at)) + 'T00:00:00Z');
    start.setUTCDate(start.getUTCDate() - 425);
    const from = start.toISOString().slice(0, 10);
    const [b, p, r] = await Promise.all([
      db
        .from('expenses')
        .select('id,unit_id,month,amount,due_date,created_at,paid_at,status', {
          count: 'exact',
        })
        .eq('community_id', c)
        .gte('due_date', from)
        .lte('created_at', at),
      db
        .from('unit_payments')
        .select('expense_id,charge_id,amount,paid_at,created_at', {
          count: 'exact',
        })
        .eq('community_id', c)
        .gte('created_at', from)
        .lte('created_at', at),
      db
        .from('transfer_reports')
        .select('expense_id,amount,created_at,reviewed_at,status', { count: 'exact' })
        .eq('community_id', c)
        .gte('created_at', from)
        .lte('created_at', at),
    ]);
    if (
      b.error ||
      p.error ||
      r.error ||
      b.data.length !== b.count ||
      p.data.length !== p.count ||
      r.data.length !== r.count
    )
      return { state: 'unavailable' };
    return collectionSignal({
      at,
      bank,
      bills: b.data.map((x) => ({ ...x, amount: Number(x.amount) })),
      payments: p.data
        .filter((x) => !x.charge_id)
        .map((x) => ({ ...x, amount: Number(x.amount) })),
      reports: r.data,
    });
  } catch {
    return { state: 'unavailable' };
  }
}
