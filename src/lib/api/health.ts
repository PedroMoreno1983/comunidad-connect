import type { HealthAdvice, HealthAdvisorInput, HealthPlanSearchResult } from '../types';

/**
 * Asesor de salud: compara isapres, Fonasa y seguros con datos públicos.
 * No guarda lo que la persona ingresa.
 */

async function readJson<T>(response: Response): Promise<T> {
    const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
    if (!response.ok || !data) throw new Error(data?.error || 'La solicitud no pudo completarse.');
    return data;
}

export const HealthAdvisorService = {
    async getAdvice(input: HealthAdvisorInput): Promise<HealthAdvice> {
        return readJson<HealthAdvice>(await fetch('/api/health/advice', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
        }));
    },

    async searchPlans(query: string, isapreCode?: number): Promise<HealthPlanSearchResult[]> {
        const params = new URLSearchParams({ q: query });
        if (isapreCode) params.set('isapre', String(isapreCode));
        const data = await readJson<{ plans: HealthPlanSearchResult[] }>(await fetch(`/api/health/plans?${params}`, { cache: 'no-store' }));
        return data.plans;
    },
};
