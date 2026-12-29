import type { CocoResolutionReport } from '../types';

/** Calidad de CoCo: "¿Te sirvió?" y la tasa de resolución global. */
export const CocoQualityService = {
    async sendFeedback(outcomeId: string, helpful: boolean): Promise<void> {
        const response = await fetch('/api/coco/feedback', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ outcomeId, helpful }),
        });
        if (!response.ok) throw new Error('No se pudo guardar tu respuesta.');
    },

    async getResolutionReport(): Promise<CocoResolutionReport> {
        const response = await fetch('/api/superadmin/coco-resolution', { cache: 'no-store' });
        const data = await response.json().catch(() => ({})) as { report?: CocoResolutionReport; error?: string };
        if (!response.ok || !data.report) throw new Error(data.error || 'No se pudo cargar la resolución de CoCo.');
        return data.report;
    },
};
