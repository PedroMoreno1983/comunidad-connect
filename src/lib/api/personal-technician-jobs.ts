import type {
    PersonalTechnicianInbox, PersonalTechnicianJob, PersonalTechnicianQuoteInput, PersonalTechnicianRequestInput,
} from '@/lib/types';

async function request<T>(path: string, method = 'GET', payload?: object) {
    const response = await fetch(path, {
        method, cache: 'no-store',
        ...(payload ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'No se pudo completar la acción.');
    return data as T;
}

const PATH = '/api/personal-technician-jobs';
const portal = (token: string) => '/api/provider-portal/' + encodeURIComponent(token) + '/personal-jobs';

export const PersonalTechnicianService = {
    create: (payload: PersonalTechnicianRequestInput) => request<{ job: PersonalTechnicianJob }>(PATH, 'POST', payload),
    list: () => request<{ jobs: PersonalTechnicianJob[] }>(PATH),
    hire: (id: string, amountClp: number) => request<{ job: PersonalTechnicianJob }>(PATH, 'PATCH', { id, amountClp, action: 'hire', acceptQuote: true }),
    cancel: (id: string) => request<{ job: PersonalTechnicianJob }>(PATH, 'PATCH', { id, action: 'cancel' }),
    inbox: (token: string) => request<PersonalTechnicianInbox>(portal(token)),
    enroll: (token: string, enabled: boolean) => request<{ optedIn: boolean }>(portal(token), 'PATCH', { action: 'enroll', enabled }),
    quote: (token: string, id: string, quote: PersonalTechnicianQuoteInput) =>
        request<{ job: PersonalTechnicianJob }>(portal(token), 'PATCH', { action: 'quote', id, ...quote }),
    decline: (token: string, id: string) => request<{ job: PersonalTechnicianJob }>(portal(token), 'PATCH', { action: 'decline', id }),
};
