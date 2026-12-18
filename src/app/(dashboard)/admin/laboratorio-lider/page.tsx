import { redirect } from 'next/navigation';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { getLiderLab } from '@/lib/server/liderLab';
import LiderLab from '@/components/admin/LiderLab';
import LiderAiLab from '@/components/admin/LiderAiLab';

export const dynamic = 'force-dynamic';

export default async function LiderLabPage() {
  const profile = await getAuthenticatedAgentProfile();
  if (profile?.role !== 'admin' || !profile.community_id) redirect('/home');

  const { attempts, prompts } = await getLiderLab();
  return (
    <main className="mx-auto max-w-4xl space-y-5 p-4 md:p-8 cc-text-primary">
      <p className="text-xs font-bold uppercase tracking-widest cc-text-secondary">Administración · Prueba experimental</p>
      <h1 className="text-3xl font-bold">Laboratorio Líder</h1>
      <LiderAiLab prompts={prompts} />
      <p>Con la app de Líder instalada en tu iPhone, prueba los cuatro enlaces en orden.
        Toca el enlace o escanea el QR desde otra pantalla. Si aparece una verificación, registra el bloqueo.
        Empieza con el carro vacío y no finalices la compra.</p>
      <LiderLab attempts={attempts} />
    </main>
  );
}
