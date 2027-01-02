import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, after } from 'next/server';
import type { SessionData } from '@/lib/coco/session-store';
import type { CoCoStreamEvent, SupermarketBasketCandidate } from '@/lib/types';

const state = vi.hoisted(() => ({
    session: null as SessionData | null,
    profile: { id: 'resident-test-id', name: 'Residente', community_id: '', role: 'resident' } as null | Record<string, string>,
    askCoCo: vi.fn(),
    compare: vi.fn(),
    from: vi.fn(),
    allowance: vi.fn(async () => null),
    readList: vi.fn(),
    eq: vi.fn(),
}));

vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after: vi.fn() }));
vi.mock('@/lib/coco/session-store', () => ({
    getSession: vi.fn(async () => state.session),
    saveDeliveredTurn: vi.fn(async (_key: string, session: SessionData) => { state.session = session; }),
}));
vi.mock('@/lib/ai/budget', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ai/budget')>(), getPersonAllowance: state.allowance }));
vi.mock('@/lib/security/rateLimit', () => ({
    enforceDistributedRateLimit: vi.fn(async () => null),
    checkDistributedRateLimitBySubject: vi.fn(async () => true),
}));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: vi.fn(async () => state.profile) }));
vi.mock('@/lib/coco/usageSignals', () => ({ recordUsageSignal: vi.fn() }));
// Registra el resultado del turno en la base; aquí se comprueba que el flujo mismo no la toque.
vi.mock('@/lib/coco/turnOutcomes', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/coco/turnOutcomes')>(), recordTurnOutcome: vi.fn(async () => null) }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({ from: state.from }),
    supabaseAdmin: { from: state.from },
}));
vi.mock('@/lib/coco/agent', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/coco/agent')>(), askCoCo: state.askCoCo }));
vi.mock('@/lib/supermarket/catalog', async importOriginal => ({
    ...await importOriginal<typeof import('@/lib/supermarket/catalog')>(),
    comparePersistedSupermarkets: state.compare,
}));

import { GET, POST } from '@/app/api/coco/route';
import { parseQuickShoppingQuote } from '@/lib/coco/quickShoppingQuote';

function ask(message: string, other: Record<string, unknown> = {}) {
    return POST(new NextRequest('http://localhost/api/coco', {
        method: 'POST', body: JSON.stringify({ message, currentPage: '/chat', ...other }),
    }));
}

const savedId = '448dd7ae-8a69-4a89-8f6b-78eba2e06f1e';
function basket(store: string, amounts: [number, number], fetchedAt = new Date().toISOString()): SupermarketBasketCandidate {
    const items = ['arroz', 'leche'].map((term, i) => ({
        id: `${store}-${term}`, name: term, store, requestedTerm: term, requestedQuantity: 1,
        quantity: 1, packUnits: 1, suppliedQuantity: 1, price: amounts[i], lineTotal: amounts[i], fetchedAt,
    }));
    return {
        store, channelType: 'retail', subtotal: amounts[0] + amounts[1], items,
        coveredCount: 2, requestedCount: 2, coveragePercent: 100, missingTerms: [], complete: true,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('OPENAI_API_KEY', 'unit-test-only');
    state.session = null;
    state.profile = { id: 'resident-test-id', name: 'Residente', community_id: '', role: 'resident' };
    state.askCoCo.mockResolvedValue({ reply: 'Respuesta del agente', updatedHistory: [] });
    state.readList.mockResolvedValue({ data: { id: savedId, body: 'arroz, leche' }, error: null });
    state.compare.mockResolvedValue({ comparisons: [basket('Jumbo', [1000, 4000]), basket('Tottus', [4000, 1000])] });
    state.from.mockImplementation((table: string) => {
        if (table !== 'supermarket_saved_lists') throw new Error(`Acceso inesperado: ${table}`);
        const query = { select: () => query, eq: state.eq.mockReturnValue(undefined), order: () => query, limit: () => query, maybeSingle: state.readList };
        state.eq.mockReturnValue(query);
        return query;
    });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('Respuesta mientras se escribe', () => {
    const stream = (body: object) => POST(new NextRequest('http://localhost/api/coco', {
        method: 'POST', headers: { Accept: 'application/x-ndjson, application/json' }, body: JSON.stringify(body),
    }));
    const read = async (response: Response) => (await response.text()).trim().split('\n').map(line => JSON.parse(line) as CoCoStreamEvent);

    it('manda el texto parcial y cierra con la misma respuesta que sin transmisión', async () => {
        state.askCoCo.mockImplementation(async (_message, _session, _user, options) => {
            options.onLive?.({ type: 'text', delta: 'Respuesta ' });
            return { reply: 'Respuesta del agente', updatedHistory: [] };
        });
        const response = await stream({ message: 'explícame cómo funciona la conserjería', currentPage: '/chat' });
        expect(response.headers.get('content-type')).toContain('application/x-ndjson');
        const events = await read(response);
        const plain = await (await ask('explícame cómo funciona la conserjería')).json();
        expect(events).toEqual([{ type: 'text', delta: 'Respuesta ' }, { type: 'done', status: 200, body: plain }]);
        expect(after).toHaveBeenCalledTimes(1);
    });

    it('un rechazo conserva su código dentro del último evento', async () => {
        state.profile = null;
        const events = await read(await stream({ message: 'hola', currentPage: '/chat' }));
        const plain = await ask('hola');
        expect(events).toEqual([{ type: 'done', status: plain.status, body: await plain.json() }]);
        expect(plain.status).toBeGreaterThanOrEqual(400);
    });

    it('si cierran el chat, el turno termina igual', async () => {
        let finish: (value: object) => void = () => undefined;
        state.askCoCo.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        const response = await stream({ message: 'explícame cómo funciona la conserjería', currentPage: '/chat' });
        await vi.waitFor(() => expect(state.askCoCo).toHaveBeenCalled());
        await response.body!.cancel();
        finish({ reply: 'Respuesta del agente', updatedHistory: [{ role: 'assistant', content: 'Respuesta del agente' }] });
        await vi.waitFor(() => expect(state.session?.conversation.at(-1)?.content).toBe('Respuesta del agente'));
    });
});

describe('Comparación rápida en el chat web', () => {
    it('cotiza el pedido en lenguaje natural con precios unitarios, totales, mínimos y faltantes', async () => {
        const terms = ['arroz grado 1 1 kg', 'leche entera 1 l'];
        const full = basket('Jumbo', [1550, 1090]);
        full.items = full.items.map((item, i) => ({
            ...item, requestedTerm: terms[i], name: terms[i], quantity: i + 2, lineTotal: item.price * (i + 2),
        }));
        full.subtotal = 6370;
        state.compare.mockResolvedValueOnce({ comparisons: [
            { ...full, minimumOrder: 25000, belowMinimum: true },
            { ...full, store: 'Tottus', items: [full.items[1]], complete: false, subtotal: 3270, missingTerms: [terms[0]] },
        ] });
        const { reply, pendingActions } = await (await ask('Compara en supermercados de Chile 2 bolsas de arroz grado 1 de 1 kg y 3 cajas de leche entera de 1 litro. Solo precios de productos equivalentes y totales por tienda. No guardes listas ni cargues carros.')).json();
        expect(state.compare).toHaveBeenCalledWith(terms, { [terms[0]]: 2, [terms[1]]: 3 }, expect.anything(), { freshOnly: false });
        expect(reply).toContain('2 × $1.550 → $3.100');
        expect(reply).toContain('3 × $1.090 → $3.270');
        expect(reply).toContain('Jumbo · Total $6.370 · bajo el mínimo de $25.000');
        expect(reply).toContain('Tottus · Subtotal parcial $3.270 · falta arroz grado 1 1 kg');
        expect(pendingActions).toBeUndefined();
        expect(state.from).not.toHaveBeenCalled();
        expect(state.askCoCo).not.toHaveBeenCalled();
    });

    it('el perfil sin comunidad recupera su chat y no puede sobrescribir un hilo de su antiguo condominio', async () => {
        state.profile = { id: 'resident-test-id', role: 'resident' };
        const read = () => GET(new NextRequest('http://localhost/api/coco?threadId=' + savedId));
        state.session = { user_context: { user_id: 'resident-test-id', community_id: 'condominio' }, conversation: [{ role: 'user', content: 'Privado' }] };
        expect((await (await read()).json()).messages).toEqual([]);
        expect((await ask('Compara precios de arroz', { threadId: savedId })).status).toBe(404);
        expect(state.compare).not.toHaveBeenCalled();
        state.session = { user_context: { user_id: 'resident-test-id', community_id: '' }, conversation: [] };
        expect((await ask('Compara precios de arroz', { threadId: savedId })).status).toBe(200);
        expect((await (await read()).json()).messages[0].text).toBe('Compara precios de arroz');
    });

    it('muestra productos sin exigir una canasta completa y distingue Líder sin carro', async () => {
        const lider = basket('Lider', [900, 1200]);
        state.compare.mockResolvedValueOnce({ comparisons: [basket('Jumbo', [1500, 1100]), { ...lider, items: [] }],
            alternativesByTerm: { arroz: [lider.items[0]] } });
        const { reply } = await (await ask('Compara producto por producto: arroz, leche')).json();
        expect(reply).toContain('$900');
        expect(reply).toContain('sin carro directo');
        expect(reply).toContain('Sin coincidencia confirmada en Lider');
        expect(state.from).not.toHaveBeenCalled();
        expect(state.askCoCo).not.toHaveBeenCalled();
    });
    it('detalla la lista del residente', async () => {
        const { reply } = await (await ask('Compara mi lista producto por producto')).json();
        expect(reply).toContain('$4.000');
        expect(state.eq).toHaveBeenCalledWith('user_id', 'resident-test-id');
    });
    it('pide confirmación al administrador y conserva la hora exacta', async () => {
        state.profile = { ...state.profile, id: 'admin-test-id', community_id: savedId, role: 'admin' };
        const result = await (await ask('Crea una votación con título «Jardín», opciones «Sol y sombra» y «Luna». Cierre exacto el 2030-12-17T19:21:30-03:00. No envíes WhatsApp.')).json();
        expect(result.pendingActions).toMatchObject([{ name: 'create_poll', input: { options: 'Sol y sombra, Luna', closes_at: '2030-12-17T22:21:30.000Z' } }]);
        expect(state.askCoCo).not.toHaveBeenCalled();
        expect(state.from).not.toHaveBeenCalled();
    });
    it('cotiza sin proveedor, solo la última lista del residente, y deja tiempo por etapa', async () => {
        vi.stubEnv('OPENAI_API_KEY', '');
        vi.stubEnv('ANTHROPIC_API_KEY', '');
        const res = await ask('Compara mi última lista');
        expect(res.status).toBe(200);
        expect(res.headers.get('server-timing')).toMatch(/saved_list;dur=.*, catalog;dur=.*, optimizer;dur=/);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        const body = await res.json();
        expect(body.reply).toContain('Jumbo (1 producto) + Tottus (1 producto)');
        expect(body.reply).toContain('$2.000');
        expect(body.reply).toContain('sin contar despacho');
        expect(body.reply).toContain(`/resident/supermercado?list=${savedId}`);
        expect(body).not.toHaveProperty('pendingActions');
        expect(body).not.toHaveProperty('autoNavigate');
        expect(state.eq).toHaveBeenCalledWith('user_id', 'resident-test-id');
        expect(state.compare).toHaveBeenCalledExactlyOnceWith(['arroz', 'leche'], { arroz: 1, leche: 1 }, { arroz: undefined, leche: undefined }, { freshOnly: true });
        expect(state.askCoCo).not.toHaveBeenCalled();
        expect(state.allowance).not.toHaveBeenCalled();
        expect(state.session?.conversation.map(turn => turn.role)).toEqual(['user', 'assistant']);
    });

    it('pide el despacho antes de afirmar que cabe en el presupuesto', async () => {
        const res = await ask('Recalcula mi última lista con un máximo de $4.000');
        expect((await res.json()).reply).toContain('necesito el despacho');
        expect(state.compare).not.toHaveBeenCalled();
        expect(state.askCoCo).not.toHaveBeenCalled();
    });

    it('recalcula después de un cambio de precio sin reutilizar la respuesta anterior', async () => {
        const command = 'Recalcula mi última lista hasta $6.000, con despacho de $500 por tienda';
        expect((await (await ask(command)).json()).reply).toContain('$3.000');
        state.compare.mockResolvedValue({ comparisons: [basket('Jumbo', [1000, 4000]), basket('Tottus', [4000, 6000])] });
        const next = (await (await ask(command)).json()).reply;
        expect(next).toContain('$5.500');
        expect(next).not.toContain('+ Tottus');
        expect(state.compare).toHaveBeenCalledTimes(2);
        expect(state.askCoCo).not.toHaveBeenCalled();
    });

    it('si el despacho saca la compra del presupuesto, no sugiere un carrito parcial', async () => {
        const res = await ask('Recalcula mi última lista hasta $2.500, con despacho de $500 por tienda');
        expect((await res.json()).reply).toContain('No encontré una canasta completa de hasta $2.500');
        expect(state.askCoCo).not.toHaveBeenCalled();
    });

    it('reporta catálogo caído o viejo sin pasar a un modelo', async () => {
        state.compare.mockRejectedValueOnce(new Error('catálogo desconectado'));
        expect((await (await ask('Compara mi última lista')).json()).reply).toContain('No pude consultar el catálogo');
        state.compare.mockResolvedValue({ comparisons: [basket('Jumbo', [1000, 4000], '2020-01-01T00:00:00Z')] });
        expect((await (await ask('Compara mi última lista')).json()).reply).toContain('No encontré una canasta completa');
        expect(state.askCoCo).not.toHaveBeenCalled();
    });

    it('no abre una lista ajena si no hay una guardada para el residente', async () => {
        state.readList.mockResolvedValue({ data: null, error: null });
        expect((await (await ask('Compara mi última lista')).json()).reply).toContain('No tienes una lista guardada');
        expect(state.compare).not.toHaveBeenCalled();
        expect(state.askCoCo).not.toHaveBeenCalled();
    });

    it('no abre listas sin sesión ni como personal', async () => {
        state.profile = null;
        expect((await ask('Compara mi última lista')).status).toBe(401);
        state.profile = { id: 'staff', role: 'concierge' };
        const res = await ask('Compara mi última lista');
        expect(res.headers.has('server-timing')).toBe(false);
        expect(state.readList).not.toHaveBeenCalled();
    });

    it('no intercepta solicitudes abiertas, adjuntos ni resoluciones pendientes', async () => {
        await ask('Arma una compra para cuatro sin lácteos');
        await ask('Compara mi última lista', { attachmentNames: ['lista.pdf'] });
        state.session = {
            conversation: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'pending', name: 'save_shopping_list', input: { body: 'arroz' } }] }],
            user_context: { user_id: 'resident-test-id', community_id: '', role: 'resident', name: 'Residente', channel: 'web' },
        };
        await ask('Compara mi última lista');
        expect(state.compare).not.toHaveBeenCalled();
        expect(state.askCoCo).toHaveBeenCalledTimes(3);
    });

    it('hace explícita la moneda y no pierde restricciones que no entiende', () => {
        expect(parseQuickShoppingQuote('Recalcula mi ultima lista hasta $40.000, con despacho de $0 por tienda'))
            .toEqual({ budget: 40_000, deliveryFee: 0 });
        for (const message of [
            'Compara mi última lista sin lácteos', 'Recalcula mi última lista hasta $40.000 y cómprala',
            'Compara mi última lista hasta $40,5', 'Compara mi última lista\nCambia los productos',
            'Compara mi última lista con despacho de $4.000', 'Compara mi lista',
        ]) expect(parseQuickShoppingQuote(message)).toBeNull();
    });
});
