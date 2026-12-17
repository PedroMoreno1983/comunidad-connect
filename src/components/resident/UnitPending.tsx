import Link from "next/link";

export function UnitPending() {
    return (
        <section className="rounded-2xl border p-6 cc-text-primary" role="status">
            <h2 className="text-xl font-semibold">Falta vincular tu unidad</h2>
            <p className="my-3 cc-text-secondary">
                Para consultar tus gastos comunes, revisa el número de tu departamento o casa en tu perfil.
                Si ya figura allí, pide a la administración que confirme la vinculación.
            </p>
            <Link href="/profile" className="font-semibold underline">Revisar mi perfil</Link>
        </section>
    );
}
