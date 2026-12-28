import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { enabled, board, decide, scan } from '@/lib/coco/control';
import { register } from '@/lib/coco/supervision';
export const maxDuration = 60;
async function handle(req: Request) {
  const profile = await getAuthenticatedAgentProfile();
  const c = profile?.community_id;
  if (!c || profile.role !== 'admin')
    return new Response(null, { status: 403 });
  try {
    if (!(await enabled(c)))
      return new Response(null, {
        status: 204,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    if (req.method === 'POST') {
      if (
        req.headers.get('content-type') !== 'application/json' ||
        req.headers.get('origin') !== new URL(req.url).origin
      )
        return new Response(null, { status: 403 });
      const input = await req.json();
      if (input.action === 'scan') await scan(c);
      else if (input.action === 'offer' || input.action === 'contract') {
        if (!(await register(c, input)))
          return new Response(null, { status: 422 });
        if (input.action === 'contract') await scan(c);
      } else if (
        input.action !== 'decision' ||
        !(await decide(c, profile.id, input))
      )
        return new Response(null, { status: 409 });
    }
    return Response.json(
      { board: await board(c) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return new Response(null, { status: 503 });
  }
}
export const GET = handle;
export const POST = handle;
