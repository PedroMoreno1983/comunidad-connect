import { requireCRM } from "@/lib/security/datawise";
export async function GET() {
  const auth = await requireCRM();
  return Response.json(
    { allowed: !auth.error },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
