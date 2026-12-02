import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Conversemos sobre tu comunidad",
  description: "Registra tu condominio en Convive Connect y activa la comunidad con CoCo.",
};

export default function AdminOnboardingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
