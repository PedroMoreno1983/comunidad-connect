import type { UtilityReceiptKey } from '../utilities/receiptKeys';
import type {
    PersonalBillExtract, ResidentBillInbox, ResidentBillProposalConfirm, ResidentUtilityAccount, ResidentUtilityAccountInput,
} from '../types';

/**
 * Cuentas: cuentas personales (luz, agua, gas, internet, autopistas, celular) del residente.
 * Privadas: el servidor solo devuelve las de quien consulta.
 */

async function readJson<T>(response: Response): Promise<T> {
    const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
    if (!response.ok || !data) throw new Error(data?.error || 'La solicitud no pudo completarse.');
    return data;
}

const BASE = '/api/resident/utility-accounts';

function receiptUrl(key: UtilityReceiptKey) {
    return `${BASE}/receipts?${new URLSearchParams({ accountId: key.accountId, period: key.period, recordedAt: key.recordedAt })}`;
}

export const UtilityAccountsService = {
    receiptUrl,

    async listReceiptKeys(signal?: AbortSignal) {
        const result = await readJson<{ receipts: UtilityReceiptKey[] }>(await fetch(`${BASE}/receipts`, { cache: 'no-store', signal }));
        return result.receipts;
    },

    async addReceipt(key: UtilityReceiptKey, file: File) {
        const body = new FormData();
        body.set('file', file, 'comprobante');
        await readJson<{ receipt: UtilityReceiptKey }>(await fetch(receiptUrl(key), { method: 'POST', body }));
    },

    async removeReceipt(key: UtilityReceiptKey) {
        await readJson<{ ok: true }>(await fetch(receiptUrl(key), { method: 'DELETE' }));
    },

    async readBill(file: File, allowVision = false): Promise<PersonalBillExtract | null> {
        const body = new FormData();
        body.set('file', file);
        if (allowVision) body.set('allowVision', 'true');
        const result = await fetch(`${BASE}/read-bill`, { method: 'POST', body });
        if (result.status === 422) {
            const data = await result.clone().json().catch(() => null) as { code?: string } | null;
            if (data?.code === 'vision_permission_required') return null;
        }
        return readJson<PersonalBillExtract>(result);
    },
    async list(): Promise<ResidentUtilityAccount[]> {
        const data = await readJson<{ accounts: ResidentUtilityAccount[] }>(await fetch(BASE, { cache: 'no-store' }));
        return data.accounts;
    },

    async create(input: ResidentUtilityAccountInput): Promise<ResidentUtilityAccount> {
        const data = await readJson<{ account: ResidentUtilityAccount }>(await fetch(BASE, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
        }));
        return data.account;
    },

    async update(id: string, changes: Partial<ResidentUtilityAccountInput> & { paidPeriod?: string | null; paidBillDueDate?: string | null }): Promise<ResidentUtilityAccount> {
        const data = await readJson<{ account: ResidentUtilityAccount }>(await fetch(BASE, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...changes, id }),
        }));
        return data.account;
    },

    async remove(id: string): Promise<void> {
        await readJson<{ ok: true }>(await fetch(`${BASE}?id=${encodeURIComponent(id)}`, { method: 'DELETE' }));
    },

    async getInbox(): Promise<ResidentBillInbox> {
        return readJson<ResidentBillInbox>(await fetch(`${BASE}/inbox`, { cache: 'no-store' }));
    },

    async rotateInbox(): Promise<{ address: string | null }> {
        return readJson<{ address: string | null }>(await fetch(`${BASE}/inbox`, { method: 'POST' }));
    },

    async confirmProposal(id: string, input: ResidentBillProposalConfirm): Promise<ResidentUtilityAccount> {
        const data = await readJson<{ account: ResidentUtilityAccount }>(await fetch(`${BASE}/proposals`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, id }),
        }));
        return data.account;
    },

    async discardProposal(id: string): Promise<void> {
        await readJson<{ ok: true }>(await fetch(`${BASE}/proposals?id=${encodeURIComponent(id)}`, { method: 'DELETE' }));
    },
};
