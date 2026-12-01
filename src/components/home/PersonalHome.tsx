"use client";

import Link from "next/link";
import { ArrowRight, Bot, Building2, Store, Wrench, Zap } from "lucide-react";
import { DisplayHeading, Eyebrow } from "@/components/cc/Eyebrow";
import { useAuth } from "@/lib/authContext";

/**
 * Inicio de una cuenta personal (sin comunidad): lo que puede usar hoy y,
 * a la vista, cómo sumar su edificio para tener todo lo demás.
 */
const features = [
    { href: "/resident/servicios", name: "Cuentas", icon: Zap, description: "Tus cuentas de luz, agua, gas, internet, TAG y celular, con aviso antes de que venzan." },
    { href: "/resident/supermercado", name: "Supermercado", icon: Store, description: "Compara precios entre supermercados y abre el carro listo en la tienda." },
    { href: "/services", name: "Maestros de confianza", icon: Wrench, description: "Gasfiter, electricista y más, de la red de Convive, con reseñas." },
];

export function PersonalHome() {
    const { user } = useAuth();
    const firstName = user?.name?.trim().split(/\s+/)[0];

    const askCoco = () => {
        window.dispatchEvent(new CustomEvent("coco:compose", { detail: { message: "Hola CoCo, ¿en qué me puedes ayudar?" } }));
    };

    return (
        <section className="mx-auto max-w-4xl space-y-6">
            <div>
                <Eyebrow>Cuenta personal</Eyebrow>
                <DisplayHeading size={36}>{firstName ? `Hola, ${firstName}` : "Inicio"}</DisplayHeading>
            </div>

            <button type="button" onClick={askCoco}
                className="flex w-full items-center gap-4 rounded-2xl border p-5 text-left transition-colors hover:bg-paper-warm"
                style={{ borderColor: "var(--cc-copper)", background: "var(--cc-paper-warm)" }}>
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white" style={{ background: "var(--cc-copper)" }}>
                    <Bot size={21} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold cc-text-primary">Pregúntale a CoCo</span>
                    <span className="block text-sm cc-text-secondary">Tus cuentas, el súper, un maestro o una duda legal: escríbele como a una persona.</span>
                </span>
                <ArrowRight size={16} aria-hidden="true" />
            </button>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {features.map(({ href, name, icon: Icon, description }) => (
                    <Link key={href} href={href} className="rounded-2xl border p-5 transition-colors hover:bg-paper-warm"
                        style={{ borderColor: "var(--cc-line)", backgroundColor: "var(--cc-paper)" }}>
                        <div className="flex items-center gap-3">
                            <Icon size={21} style={{ color: "var(--cc-copper)" }} aria-hidden="true" />
                            <h2 className="flex-1 text-lg font-semibold cc-text-primary">{name}</h2>
                            <ArrowRight size={16} aria-hidden="true" />
                        </div>
                        <p className="mt-2 text-sm cc-text-secondary">{description}</p>
                    </Link>
                ))}
            </div>

            <Link href="/bienvenida" className="flex items-center gap-4 rounded-2xl border p-5 transition-colors hover:bg-paper-warm"
                style={{ borderColor: "var(--cc-line-strong)", background: "var(--cc-paper)" }}>
                <Building2 size={24} style={{ color: "var(--cc-sage)" }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                    <span className="block font-semibold cc-text-primary">¿Vives en un condominio?</span>
                    <span className="block text-sm cc-text-secondary">Vincúlalo con el código de tu administración o su dirección y verás gastos comunes, reservas, avisos y tu comunidad.</span>
                </span>
                <ArrowRight size={16} aria-hidden="true" />
            </Link>
        </section>
    );
}
