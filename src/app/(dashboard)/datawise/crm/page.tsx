import { redirect } from "next/navigation";
import { requireCRM } from "@/lib/security/datawise";
import CRM from "./CRM";

export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await requireCRM();
  if (access.error) redirect("/home");
  return <CRM />;
}
