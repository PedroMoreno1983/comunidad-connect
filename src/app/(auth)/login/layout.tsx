import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ingresa a tu comunidad",
  description: "Acceso a Convive Connect para administración, residentes y conserjería.",
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
