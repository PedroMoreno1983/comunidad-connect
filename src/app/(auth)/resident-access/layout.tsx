import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Acceso de residentes",
};

export default function ResidentAccessLayout({ children }: { children: React.ReactNode }) {
  return children;
}
