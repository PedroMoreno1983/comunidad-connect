import type { NetworkProviderRow } from '@/lib/types';

export function personalActivationStep(row: Pick<NetworkProviderRow, 'verified' | 'personalActivation'>) {
    const docs = row.personalActivation;
    if (docs === undefined) return { label: 'No aplica', description: 'La activación es para maestros externos de la Red Convive.' };
    if (!docs) return { label: 'Por confirmar', description: 'No se pudo consultar la activación. Recarga la página para reintentar.' };
    if (!row.verified) {
        if (docs.pendingDocuments > 0) return { label: 'Revisión pendiente', description: 'Abre Documentos y revisa los archivos pendientes antes de verificar el perfil.' };
        if (docs.approvedDocuments > 0) return { label: 'Falta verificar perfil', description: 'Hay documentos aprobados. Si la evidencia es suficiente, pulsa Verificar perfil.' };
        return { label: 'Falta verificar perfil', description: 'Revisa los antecedentes antes de verificar el perfil. Aprobar documentos no lo verifica automáticamente.' };
    }
    if (!docs.hasActiveLink) return { label: 'Falta enlace vigente', description: 'Crea un enlace privado para que el maestro acceda a Solicitudes de hogares.' };
    if (!docs.optedIn) return { label: 'Falta que el maestro active', description: 'El maestro debe entrar a su enlace privado vigente y aceptar en Solicitudes de hogares. No necesita otro enlace ni otra cuenta.' };
    return { label: 'Activo', description: 'Las cuentas personales ya pueden pedirle cotizaciones.' };
}
