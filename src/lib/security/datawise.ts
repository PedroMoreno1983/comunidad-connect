import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase/supabaseAdmin";

export async function requireCRM() {
  const deny = () => ({
    error: NextResponse.json(
      { error: "Acceso restringido" },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    ),
  });
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (
    error ||
    !user?.email_confirmed_at ||
    !user.email?.toLowerCase().endsWith("@datawiseconsultoria.com")
  )
    return deny();
  const member = await getSupabaseAdmin()
    .from("datawise_crm_members")
    .select("user_id")
    .eq("user_id", user.id)
    .eq("email", user.email.toLowerCase())
    .maybeSingle();
  if (member.error || !member.data) return deny();
  return { user, error: undefined };
}
