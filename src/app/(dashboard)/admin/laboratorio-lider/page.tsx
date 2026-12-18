import { redirect } from 'next/navigation';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { getLiderLab, getLiderMetrics } from '@/lib/server/liderLab';
import LiderLab from '@/components/admin/LiderLab';
import LiderAiLab from '@/components/admin/LiderAiLab';

export const dynamic = 'force-dynamic';

export default async function LiderLabPage() {
  const profile = await getAuthenticatedAgentProfile();
  if (profile?.role !== 'admin' || !profile.community_id) redirect('/home');

  const [{ attempts, prompts }, metrics] = await Promise.all([getLiderLab(), getLiderMetrics()]);
  return (
    <main className="mx-auto max-w-4xl space-y-5 p-4 md:p-8 cc-text-primary">
      <p className="text-xs font-bold uppercase tracking-widest cc-text-secondary">Administración · Prueba experimental</p>
      <h1 className="text-3xl font-bold">Laboratorio Líder</h1>
      <section className="space-y-3 rounded-2xl border border-neutral-300 p-4">
        <h2 className="text-xl font-bold">Carros asistidos de tu comunidad</h2>
        {metrics ? <>
          <p className="text-sm cc-text-secondary">Desde el inicio del servicio el {metrics.since} (Chile). Los datos se actualizan al abrir la página.</p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {metrics.values.map(({ label, value }) => (
              <div key={label} className="rounded-xl border p-3">
                <dt className="text-xs cc-text-secondary">{label}</dt>
                <dd className="text-xl font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs cc-text-secondary">Un carro completo requiere comprobar todas las cantidades. Las sesiones interrumpidas antes de la revisión final quedan fuera del conteo de productos.</p>
        </> : <p>Las métricas del visor no están disponibles en este momento.</p>}
      </section>
      <p>Para probar el carro, empieza con el carro vacío y no finalices la compra. Si aparece una verificación, registra el bloqueo.</p>
      <LiderLab attempts={attempts} />
      <LiderAiLab prompts={prompts} />
    </main>
  );
}
