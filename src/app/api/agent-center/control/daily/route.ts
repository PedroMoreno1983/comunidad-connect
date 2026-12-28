import {
  authorizeScheduler,
  schedulerSecrets,
} from '@/lib/agent-center/schedulerAuth';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { scan } from '@/lib/coco/control';
export const maxDuration = 60;
export async function GET(req: Request) {
  if (
    authorizeScheduler(
      req.headers.get('authorization'),
      schedulerSecrets([process.env.CRON_SECRET, process.env.SCHEDULER_SECRET]),
    ) !== 'ok'
  )
    return new Response(null, { status: 401 });
  const r = await getSupabaseAdmin()
    .from('coco_control_sites')
    .select('community_id');
  if (r.error) return new Response(null, { status: 503 });
  let failed = 0;
  for (const site of r.data) {
    try {
      await scan(site.community_id);
    } catch {
      failed++;
    }
  }
  return Response.json(
    { failed, sites: r.data.length },
    { status: failed ? 503 : 200 },
  );
}
