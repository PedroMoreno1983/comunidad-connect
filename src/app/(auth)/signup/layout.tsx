import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Crear cuenta",
  description: "Crea tu cuenta de Convive Connect y súmate a tu comunidad.",
};

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children;
}
