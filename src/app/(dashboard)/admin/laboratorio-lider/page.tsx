import { redirect } from 'next/navigation';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { getLiderLab } from '@/lib/server/liderLab';
import LiderLab from '@/components/admin/LiderLab';

export const dynamic = 'force-dynamic';

export default async function LiderLabPage() {
  const profile = await getAuthenticatedAgentProfile();
  if (profile?.role !== 'admin' || !profile.community_id) redirect('/home');

  const attempts = await getLiderLab();
  return (
    <main className="mx-auto max-w-4xl space-y-5 p-4 md:p-8 cc-text-primary">
      <p className="text-xs font-bold uppercase tracking-widest cc-text-secondary">Administración · Prueba experimental</p>
      <h1 className="text-3xl font-bold">Laboratorio Líder</h1>
      <p>Comprueba si la app de Líder recibe los productos y las cantidades. Empieza con el carro vacío.
        Usa el enlace en tu teléfono o escanea el QR desde otra pantalla, una sola vez por intento.
        Revisa el carro sin finalizar la compra.</p>
      {attempts.length ? <LiderLab attempts={attempts} /> : (
        <p role="alert">No se pudo validar la canasta completa en el catálogo. Vuelve a intentarlo más tarde.</p>
      )}
    </main>
  );
}
