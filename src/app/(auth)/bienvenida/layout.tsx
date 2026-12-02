import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "¿Cuál es tu edificio?",
};

export default function BienvenidaLayout({ children }: { children: React.ReactNode }) {
  return children;
}
