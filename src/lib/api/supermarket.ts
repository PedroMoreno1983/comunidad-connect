import {
    FamilyPreferences,
    FamilyQuote,
    SupermarketCartHandoff,
    SupermarketCartHandoffItem,
    SupermarketCatalogResponse,
    SupermarketListResolution,
    SavedShoppingList,
    SupermarketSearchResponse,
    SupermarketGroupComparison,
    SupermarketGroupCreateInput,
    SupermarketGroupOrder,
    SupermarketSimulationResult,
    ShoppingReviewResponse,
    ShoppingSuggestionsResponse,
    ShoppingTermReview,
    ShoppingTermSuggestion,
    SupermarketAlternativesResponse,
    SupermarketHistoryResponse,
    SupermarketSealAlternative,
    SupermarketSealsResponse,
} from '../types';
import { readApi } from './_shared';

async function readJsonResponse<T>(response: Response, fallback = 'La solicitud no pudo completarse.'): Promise<T> {
    const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
    if (!response.ok || !data) {
        throw new Error(data?.error || fallback);
    }
    return data;
}

function postJson(url: string, body: unknown, init: RequestInit = {}): Promise<Response> {
    return fetch(url, { ...init, method: init.method ?? 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export const SupermarketCartService = {
    async prepareHandoff(
        store: string,
        items: SupermarketCartHandoffItem[],
    ): Promise<SupermarketCartHandoff> {
        const response = await fetch('/api/supermarket/cart-handoff', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ store, items }),
        });
        return readJsonResponse<SupermarketCartHandoff>(response);
    },

    /**
     * Total que cobra la tienda por esta canasta (simulación VTEX). Lider y aCuenta
     * no la exponen: responden supported:false y la pantalla debe decirlo.
     */
    async quoteRealTotal(
        store: string,
        items: Array<{ sku?: string; quantity: number }>,
    ): Promise<SupermarketSimulationResult> {
        const response = await fetch('/api/supermarket/real-total', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ store, items }),
        });
        const data = await response.json().catch(() => null) as SupermarketSimulationResult | null;
        if (!response.ok || !data) {
            return { supported: true, complete: false, reason: data?.error || 'No se pudo consultar el total en la tienda.' };
        }
        return data;
    },
};

export const SupermarketCatalogService = {
    async extractList(file: File): Promise<string> {
        const form = new FormData();
        form.append('file', file);
        const response = await fetch('/api/supermarket/list-upload', { method: 'POST', body: form });
        const data = await readJsonResponse<{ list: string }>(response);
        return data.list;
    },
    async resolveList(store: string, list: string, signal?: AbortSignal): Promise<SupermarketListResolution[]> {
        const response = await fetch('/api/supermarket/catalog/resolve', {
            method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ store, list }),
        });
        const data = await readJsonResponse<{ resolved: SupermarketListResolution[] }>(response);
        return data.resolved;
    },
    async search(store: string, query: string, page: number, signal?: AbortSignal): Promise<SupermarketCatalogResponse> {
        const params = new URLSearchParams({ store, q: query, page: String(page) });
        const response = await fetch(`/api/supermarket/catalog?${params}`, { signal });
        return readJsonResponse<SupermarketCatalogResponse>(response);
    },
    async familyQuote(preferences: FamilyPreferences) {
        return readApi<FamilyQuote>('/api/supermarket/savings', 'No pudimos comparar esta lista.', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ listId: preferences.listId, maxStores: preferences.maxStores, brands: preferences.brands }),
        });
    },
    async savedLists(): Promise<SavedShoppingList[]> {
        const data = await readApi<{ lists: SavedShoppingList[] }>('/api/supermarket/lists', 'No se pudieron leer tus listas.');
        return data.lists;
    },
    async saveList(input: { id?: string | null; body: string; store?: string | null }, keepalive = false): Promise<SavedShoppingList> {
        const data = await readApi<{ list: SavedShoppingList }>('/api/supermarket/lists', 'No se pudo guardar la lista.', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
            keepalive,
        });
        return data.list;
    },
    async deleteList(id: string): Promise<void> {
        await readApi<{ deleted: boolean }>(`/api/supermarket/lists?id=${encodeURIComponent(id)}`, 'No se pudo borrar la lista.', {
            method: 'DELETE',
        });
    },
    async compare(message: string, signal?: AbortSignal, fallback?: string, preservePackageSize = false): Promise<SupermarketSearchResponse> {
        const response = await postJson('/api/supermarket', preservePackageSize ? { message, preservePackageSize } : { message }, { signal });
        return readJsonResponse<SupermarketSearchResponse>(response, fallback);
    },
};

/**
 * Lo que el comparador personal (/resident/supermercado/comparador) pide al
 * backend además de comparar: sugerencias y revisión de lo que se escribe,
 * memoria de compras, total real, sellos y alternativas con menos sellos.
 */
export const SupermarketComparatorService = {
    async getSuggestions(term: string): Promise<ShoppingTermSuggestion[]> {
        const response = await fetch(`/api/supermarket/sugerencias?q=${encodeURIComponent(term)}`);
        const data = await readJsonResponse<ShoppingSuggestionsResponse>(response);
        return data.suggestions ?? [];
    },
    async checkTerms(terms: string[]): Promise<ShoppingTermReview[]> {
        const data = await readJsonResponse<ShoppingReviewResponse>(await postJson('/api/supermarket/revision', { terms }));
        return data.items ?? [];
    },
    async getHistory(): Promise<SupermarketHistoryResponse> {
        return readJsonResponse<SupermarketHistoryResponse>(await fetch('/api/supermarket/history'));
    },
    async recordPurchase(store: string, terms: Array<{ term: string; quantity: number; unit?: string }>): Promise<void> {
        const fallback = 'No se guardó la compra. Revisa que la memoria siga activa.';
        const data = await readJsonResponse<SupermarketHistoryResponse>(
            await postJson('/api/supermarket/history', { confirmed: true, store, terms }),
            fallback,
        );
        if (!data.recorded) throw new Error(data.error || fallback);
    },
    async setHistoryEnabled(enabled: boolean): Promise<void> {
        const response = await postJson('/api/supermarket/history', { enabled }, { method: 'PATCH' });
        if (!response.ok) throw new Error('No se pudo cambiar la preferencia.');
    },
    /** Total real de una canasta. A diferencia de SupermarketCartService.quoteRealTotal, falla con el motivo en vez de devolverlo. */
    async quoteBasketTotal(store: string, items: Array<{ sku?: string; quantity: number }>): Promise<SupermarketSimulationResult> {
        return readJsonResponse<SupermarketSimulationResult>(
            await postJson('/api/supermarket/real-total', { store, items }),
            'No se pudo consultar el total real.',
        );
    },
    async getSeals(store: string, skus: string[]): Promise<SupermarketSealsResponse> {
        return readJsonResponse<SupermarketSealsResponse>(
            await postJson('/api/supermarket/seals', { store, skus }),
            'No se pudieron consultar los sellos.',
        );
    },
    async getAlternatives(store: string, items: Array<{ sku?: string; requestedTerm: string; requestedUnit?: string; name: string; price: number }>): Promise<SupermarketSealAlternative[]> {
        const data = await readJsonResponse<SupermarketAlternativesResponse>(
            await postJson('/api/supermarket/alternatives', { store, items }),
            'No se pudieron buscar alternativas.',
        );
        return data.alternatives ?? [];
    },
};

export const SupermarketGroupService = {
    async list(): Promise<SupermarketGroupOrder[]> {
        const response = await fetch('/api/supermarket/group-orders', {
            cache: 'no-store',
            headers: { Accept: 'application/json' },
        });
        const data = await readJsonResponse<{ orders: SupermarketGroupOrder[] }>(response);
        return data.orders;
    },

    async create(input: SupermarketGroupCreateInput): Promise<SupermarketGroupOrder> {
        const response = await fetch('/api/supermarket/group-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'create', ...input }),
        });
        const data = await readJsonResponse<{ order: SupermarketGroupOrder }>(response);
        return data.order;
    },

    /** Registra que el organizador dio por recibido el pago de un vecino. */
    async settle(orderId: string, memberUserId: string, paid: boolean): Promise<SupermarketGroupOrder> {
        const response = await fetch('/api/supermarket/group-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'settle', orderId, memberUserId, paid }),
        });
        const data = await readJsonResponse<{ order: SupermarketGroupOrder }>(response);
        return data.order;
    },

    async join(orderId: string, shoppingList: string): Promise<SupermarketGroupOrder> {
        const response = await fetch('/api/supermarket/group-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'join', orderId, shoppingList }),
        });
        const data = await readJsonResponse<{ order: SupermarketGroupOrder }>(response);
        return data.order;
    },

    async compare(orderId: string): Promise<SupermarketGroupComparison[]> {
        const response = await fetch('/api/supermarket/group-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'compare', orderId }),
        });
        const data = await readJsonResponse<{ comparisons: SupermarketGroupComparison[] }>(response);
        return data.comparisons;
    },

    /** Cierra la compra con la canasta de `store`; sin store, la completa más barata. */
    async lock(orderId: string, store?: string): Promise<SupermarketGroupOrder> {
        const response = await fetch('/api/supermarket/group-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'lock', orderId, store }),
        });
        const data = await readJsonResponse<{ order: SupermarketGroupOrder }>(response);
        return data.order;
    },

    /** Registra el total de la boleta; el reparto entre vecinos se ajusta a ese monto. */
    async recordPurchase(orderId: string, finalTotal: number): Promise<SupermarketGroupOrder> {
        const response = await fetch('/api/supermarket/group-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'record_purchase', orderId, finalTotal }),
        });
        const data = await readJsonResponse<{ order: SupermarketGroupOrder }>(response);
        return data.order;
    },

    async review(orderId: string, approved: boolean, coordinatorId?: string, note?: string): Promise<SupermarketGroupOrder> {
        const response = await fetch('/api/supermarket/group-orders', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'review', orderId, approved, coordinatorId, note }),
        });
        const data = await readJsonResponse<{ order: SupermarketGroupOrder }>(response);
        return data.order;
    },
};

/* ── Estacionamientos ───────────────────────────────────────── */
