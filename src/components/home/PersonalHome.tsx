import Link from "next/link";
import { PiggyBank, ArrowRight, HeartPulse, Store, Users, Wrench, Zap } from "lucide-react";
import { DisplayHeading, Eyebrow } from "@/components/cc/Eyebrow";

const features = [
    { href: "/resident/ahorro", name: "Mi ahorro familiar", icon: PiggyBank, description: "Compara tus compras y revisa lo que gastaste.", action: "Revisar mi ahorro" },
    { href: "/resident/salud", name: "Mi plan de salud", icon: HeartPulse, description: "Compara estimaciones de isapre, Fonasa y seguros.", action: "Comparar planes" },
    { href: "/resident/supermercado", name: "Supermercado", icon: Store, description: "Arma tu lista y compara precios antes de comprar.", action: "Comparar mi lista" },
    { href: "/resident/servicios", name: "Cuentas", icon: Zap, description: "Organiza tus cuentas de luz, agua, gas, internet, TAG y celular.", action: "Ver mis cuentas" },
    { href: "/services", name: "Técnicos", icon: Wrench, description: "Explora la red Convive de electricidad, gasfitería y otros oficios.", action: "Encontrar un técnico" },
];

export function PersonalHome({ name }: { name?: string }) {
    const firstName = name && !name.includes("@") && name !== "Usuario" ? name.trim().split(/\s+/)[0] : "";

    return (
        <section className="mx-auto max-w-5xl space-y-6 pb-20 lg:pb-0">
            <header className="rounded-3xl border bg-[var(--cc-paper-warm)] p-6 sm:p-9" style={{ borderColor: "var(--cc-line)" }}>
                <Eyebrow className="mb-3">Mi hogar</Eyebrow>
                <DisplayHeading size={36}>{firstName ? `Hola, ${firstName}.` : "Te damos la bienvenida."}</DisplayHeading>
                <p className="mt-4 max-w-xl text-base leading-relaxed cc-text-secondary">
                    ¿Qué quieres resolver hoy? Organiza tu hogar desde Convive, incluso si tu edificio aún no está vinculado.
                </p>
            </header>
            <div className="grid gap-4 sm:grid-cols-2">
                {features.map(({ href, name: featureName, icon: Icon, description, action }) => (
                    <Link key={href} href={href} className="group flex flex-col rounded-2xl border bg-[var(--cc-paper)] p-5 transition-colors hover:bg-paper-warm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cc-copper)]" style={{ borderColor: "var(--cc-line)" }}>
                        <Icon size={22} style={{ color: "var(--cc-copper)" }} aria-hidden="true" />
                        <h2 className="mt-3 text-lg font-semibold cc-text-primary">{featureName}</h2>
                        <p className="mb-4 mt-1 text-sm leading-6 cc-text-secondary">{description}</p>
                        <span className="mt-auto inline-flex items-center gap-2 text-sm font-semibold cc-text-primary group-hover:underline">
                            {action} <ArrowRight size={16} aria-hidden="true" />
                        </span>
                    </Link>
                ))}
            </div>
            <section className="flex flex-col gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: "var(--cc-line)" }}>
                <div className="flex items-start gap-3">
                    <Users size={20} className="mt-0.5 shrink-0 cc-text-secondary" aria-hidden="true" />
                    <div>
                        <h2 className="font-semibold cc-text-primary">¿Tu edificio usa Convive?</h2>
                        <p className="mt-1 text-sm cc-text-secondary">Vincúlalo para acceder a gastos comunes, reservas y visitas, según los servicios de tu comunidad.</p>
                    </div>
                </div>
                <Link href="/bienvenida" className="shrink-0 text-sm font-semibold underline cc-text-primary">Vincular mi comunidad</Link>
            </section>
        </section>
    );
}
