import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { enabled, board, decide } from '@/lib/coco/control';
import { register, runReview } from '@/lib/coco/supervision';
const scan = (c: string) => runReview(c, 'Manual', false);
import { assurance, upload } from '@/lib/coco/assurance';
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
      if (req.headers.get('origin') !== new URL(req.url).origin)
        return new Response(null, { status: 403 });
      if (req.headers.get('content-type')?.startsWith('multipart/form-data;')) {
        if (
          Number(req.headers.get('content-length') || Infinity) > 4000000 ||
          !(await upload(c, profile.id, (await req.formData()).getAll('files')))
        )
          return new Response(null, { status: 422 });
      } else {
        if (req.headers.get('content-type') !== 'application/json')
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
    }
    const b = await board(c);
    return Response.json(
      { board: b ? await assurance(c, profile.id, b) : null },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return new Response(null, { status: 503 });
  }
}
export const GET = handle;
export const POST = handle;
