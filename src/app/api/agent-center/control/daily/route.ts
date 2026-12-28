import {
  authorizeScheduler,
  schedulerSecrets,
} from '@/lib/agent-center/schedulerAuth';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { daily } from '@/lib/coco/supervision';
export const maxDuration = 60;
export async function GET(req: Request) {
  if (
    authorizeScheduler(
      req.headers.get('authorization'),
      schedulerSecrets([process.env.CRON_SECRET, process.env.SCHEDULER_SECRET]),
    ) !== 'ok'
  )
    return new Response(null, { status: 401 });
  return run('Vercel');
}
export async function POST(req: Request) {
  const ticket = req.headers
    .get('authorization')
    ?.match(/^Bearer ([a-f0-9-]{36})$/i)?.[1];
  if (!ticket) return new Response(null, { status: 401 });
  const used = await getSupabaseAdmin()
    .from('coco_control_ticks')
    .delete()
    .eq('id', ticket)
    .gte('created_at', new Date(Date.now() - 180000).toISOString())
    .select('id');
  if (!used.data?.length) return new Response(null, { status: 401 });
  return run('Supabase Cron');
}
async function run(origin: string) {
  const r = await getSupabaseAdmin()
    .from('coco_control_sites')
    .select('community_id');
  if (r.error) return new Response(null, { status: 503 });
  let failed = 0;
  for (const site of r.data) {
    try {
      await daily(site.community_id, origin);
    } catch {
      failed++;
    }
  }
  return Response.json(
    { failed, sites: r.data.length },
    { status: failed ? 503 : 200 },
  );
}
