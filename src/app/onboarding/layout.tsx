import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sube tus datos y CoCo arma el edificio operativo",
  description: "La activación parte con documentos reales, interpretación asistida y aprobación antes de crear usuarios, gastos o invitaciones.",
  alternates: { canonical: "/onboarding" },
};

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
