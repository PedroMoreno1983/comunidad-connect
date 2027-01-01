/**
 * Fallas parecidas a las del 29-12-2026 (revisión del 01-01-2027): cifras
 * repetidas sin consultar, listas cortadas sin avisar, datos que CoCo no podía
 * ver y errores de consulta contados como "no tienes nada". Una prueba por falla.
 * La base es falsa pero filtra, ordena y corta de verdad. No llama a ningún modelo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const ids = vi.hoisted(() => ({
    community: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', me: 'cccccccc-cccc-4ccc-accc-cccccccccccc',
    unit: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', other: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
}));
const db = vi.hoisted(() => ({
    tables: {} as Record<string, Row[]>, failing: new Set<string>(), inserts: [] as { table: string; values: Row }[],
    rpcs: [] as { fn: string; args: Row }[], rpcError: null as { message: string } | null,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/supabaseAdmin', () => {
    const from = (table: string) => {
        let rows = [...(db.tables[table] ?? [])];
        let counted = false;
        let limit = Infinity;
        const orders: [string, boolean][] = [];
        const q: Record<string, unknown> = {};
        const where = (test: (row: Row) => boolean) => { rows = rows.filter(test); return q; };
        q.select = (_columns: string, options?: { count?: string }) => { counted ||= options?.count === 'exact'; return q; };
        q.eq = (key: string, value: unknown) => where(row => row[key] === value);
        q.neq = (key: string, value: unknown) => where(row => row[key] !== value);
        q.is = (key: string, value: unknown) => where(row => (row[key] ?? null) === value);
        q.in = (key: string, values: unknown[]) => where(row => values.includes(row[key]));
        q.gte = (key: string, value: string) => where(row => String(row[key]) >= value);
        q.gt = (key: string, value: string) => where(row => String(row[key]) > value);
        q.lt = (key: string, value: string) => where(row => String(row[key]) < value);
        q.or = (expression: string) => where(row => expression.split(',').some(part => { const [key, , value] = part.split('.'); return row[key] === value; }));
        q.order = (key: string, options?: { ascending?: boolean }) => { orders.push([key, options?.ascending !== false]); return q; };
        q.limit = (value: number) => { limit = value; return q; };
        q.insert = (values: Row) => { db.inserts.push({ table, values }); rows = [{ id: 'nuevo', ...values }]; return q; };
        const result = () => {
            if (db.failing.has(table)) return { data: null, count: null, error: { message: 'sin conexión' } };
            const sorted = [...rows].sort((a, b) => {
                for (const [key, ascending] of orders) {
                    const order = String(a[key] ?? '').localeCompare(String(b[key] ?? ''));
                    if (order) return ascending ? order : -order;
                }
                return 0;
            });
            return { data: sorted.slice(0, limit), count: counted ? rows.length : null, error: null };
        };
        const one = async () => { const { data, error } = result(); return { data: data?.[0] ?? null, error }; };
        q.maybeSingle = one;
        q.single = one;
        q.then = (ok: (value: unknown) => unknown, fail?: (error: unknown) => unknown) => Promise.resolve(result()).then(ok, fail);
        return q;
    };
    const rpc = async (fn: string, args: Row) => { db.rpcs.push({ fn, args }); return { data: 'reserva-1', error: db.rpcError }; };
    const client = { from, rpc };
    return { supabaseAdmin: client, getSupabaseAdmin: () => client };
});
vi.mock('@/lib/ai/telemetry', () => ({ recordAiEvent: vi.fn() }));

import { requiredMutationTool } from '@/lib/coco/agent';
import { listActiveVisitors } from '@/lib/coco/accessTools';
import { listOpenCases } from '@/lib/coco/adminReviewTools';
import { listCommunityAgenda } from '@/lib/coco/communityAgenda';
import { listCommunityInitiatives } from '@/lib/coco/convivenciaTools';
import { listDealsForUser } from '@/lib/coco/dealTools';
import { debtReadTool, ownStatusReadTool } from '@/lib/coco/lightTurn';
import { listServiceRequests } from '@/lib/coco/operationsTools';
import { getProactiveContext } from '@/lib/coco/proactive';
import { myStorageForResident, searchStorageForResident } from '@/lib/coco/storageTools';
import { MUTATING_TOOLS, TOOL_DEFINITIONS, isToolAllowedForRole } from '@/lib/coco/tools';
import { executeCommunityTool } from '@/lib/coco/tools/executors/community';
import { executeOperationsTool } from '@/lib/coco/tools/executors/operations';
import { executeRentalsTool } from '@/lib/coco/tools/executors/rentals';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';

const resident = { user_id: ids.me, role: 'resident', community_id: ids.community, unit_id: ids.unit };
const admin = { ...resident, role: 'admin' };
const concierge = { ...resident, role: 'concierge' };
const inCommunity = (rows: Row[]) => rows.map(row => ({ community_id: ids.community, ...row }));
const many = (count: number, make: (index: number) => Row) => inCommunity(Array.from({ length: count }, (_, index) => make(index)));
const rentals = async (name: string, input: Record<string, string> = {}, user = resident) => await executeRentalsTool(name, input, user) as Row;
const operations = async (name: string, input: Record<string, string> = {}, user = resident) => await executeOperationsTool(name, input, user) as Row;
const community = async (name: string, input: Record<string, string> = {}) => await executeCommunityTool(name, input, resident) as Row;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T15:00:00Z')); // 12:00 en Chile
    db.tables = { units: inCommunity([{ id: ids.unit, number: '504' }]) };
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://base.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'prueba');
    db.failing = new Set(); db.inserts = []; db.rpcs = []; db.rpcError = null;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('reservas de espacios comunes', () => {
    const spaces = [{ id: 'futbol', name: 'Cancha de futbolito', is_active: true }, { id: 'tenis', name: 'Cancha de tenis', is_active: true }, { id: 'salon', name: 'Salón', is_active: true }];
    const booking = { date: '2027-01-02', start_time: '10:00', end_time: '12:00' };
    beforeEach(() => { db.tables.amenities = inCommunity(spaces); db.tables.bookings = []; });

    it('con dos espacios parecidos pregunta cuál, y no reserva uno cualquiera', async () => {
        expect(await rentals('check_availability', { space_name: 'la cancha', date: '2027-01-02' })).toMatchObject({ espacios: ['Cancha de futbolito', 'Cancha de tenis'] });
        expect(await rentals('create_reservation', { space_name: 'cancha', ...booking })).toHaveProperty('error');
        expect(db.rpcs).toEqual([]);
        await rentals('create_reservation', { space_name: 'cancha tenis', ...booking });
        expect(db.rpcs[0].args.p_amenity_id).toBe('tenis');
    });
    it('encuentra el espacio sin tildes', async () => {
        expect(await rentals('check_availability', { space_name: 'salon', date: '2027-01-02' })).toMatchObject({ space: 'Salón', free_all_day: true });
    });
    it('un tramo ocupado no deja todo el día como no disponible', async () => {
        db.tables.bookings = inCommunity([{ amenity_id: 'salon', status: 'confirmed', ...booking }]);
        const result = await rentals('check_availability', { space_name: 'salon', date: '2027-01-02' });
        expect(result).not.toHaveProperty('available');
        expect(result).toMatchObject({ free_all_day: false, occupied_slots: [{ start_time: '10:00', end_time: '12:00' }], note: expect.stringMatching(/resto del día está libre/) });
    });
    it('de noche, "hoy" es el día de Chile; y un horario que ya pasó no se reserva', async () => {
        vi.setSystemTime(new Date('2027-01-02T00:30:00Z')); // 21:30 del 1 de enero en Chile
        expect(await rentals('create_reservation', { space_name: 'salon', date: '2027-01-01', start_time: '22:00', end_time: '23:00' })).toMatchObject({ success: true });
        expect(await rentals('create_reservation', { space_name: 'salon', date: '2027-01-01', start_time: '18:00', end_time: '20:00' })).toMatchObject({ error: expect.stringMatching(/ya pasó/) });
    });
    it('dice "ocupado" solo si la base lo dice', async () => {
        const errorFor = async (message: string) => { db.rpcError = { message }; return (await rentals('create_reservation', { space_name: 'salon', ...booking })).error; };
        expect(await errorFor('BOOKING_CONFLICT')).toMatch(/ocupar/);
        for (const cause of ['USER_OUTSIDE_COMMUNITY', 'AMENITY_NOT_AVAILABLE', 'INVALID_BOOKING_TIME', 'connection reset']) expect(await errorFor(cause), cause).not.toMatch(/ocupa/);
    });
    it('las reservas pasadas no tapan las que vienen', async () => {
        db.tables.bookings = [...many(30, i => ({ id: `vieja-${i}`, date: '2026-12-01', status: 'confirmed' })), ...inCommunity([{ id: 'nueva', date: '2027-01-05', status: 'confirmed' }])];
        expect(await rentals('list_pending_bookings', {}, admin)).toMatchObject({ total: 1, bookings: [{ id: 'nueva' }] });
    });
    it('la agenda omite lo que ya terminó hoy y avisa si está cortada', async () => {
        db.tables.bookings = [...inCommunity([{ date: '2027-01-01', start_time: '08:00', end_time: '09:00', status: 'confirmed', user_id: ids.me }]), ...many(45, () => ({ date: '2027-01-03', start_time: '10:00', end_time: '11:00', status: 'confirmed', user_id: ids.me }))];
        const agenda = await listCommunityAgenda(ids.community, 'resident', ids.me);
        expect(agenda.bookings.every(row => row.date === '2027-01-03')).toBe(true);
        expect(agenda.bookings_note).toMatch(/40 de 46/);
    });
});

describe('reclamos', () => {
    const claim = (row: Row) => ({ status: 'open', category: 'otro', created_at: '2026-12-30', ...row });
    it('el reclamo queda a nombre de quien lo hizo: lo ve en sus casos y recibe los avisos', async () => {
        await operations('create_claim', { description: 'Hay una filtración en el baño', category: 'MANTENCIÓN' });
        expect(db.inserts.find(insert => insert.table === 'coco_cases')?.values).toMatchObject({ user_id: ids.me, unit_id: ids.unit, community_id: ids.community });
    });
    it('"mis reclamos" trae los propios y los de la unidad, también los cerrados, y nada ajeno', async () => {
        db.tables.coco_cases = inCommunity([claim({ id: 'mio', user_id: ids.me }), claim({ id: 'unidad', unit_id: ids.unit, status: 'closed' }), claim({ id: 'ajeno', user_id: ids.other })]);
        const result = await operations('list_my_claims');
        expect((result.claims as Row[]).map(row => row.id).sort()).toEqual(['mio', 'unidad']);
        expect(await operations('get_claim_status', { claim_id: 'mio' })).toMatchObject({ id: 'mio' });
        expect(await operations('get_claim_status', { claim_id: 'ajeno' })).toHaveProperty('error');
    });
    it('con más reclamos de los que muestra, dice el total real', async () => {
        db.tables.coco_cases = many(27, i => claim({ id: `c${i}`, user_id: ids.me }));
        expect(await operations('list_my_claims')).toMatchObject({ total: 27, note: expect.stringMatching(/20 de 27/) });
        expect(await listOpenCases(getSupabaseAdmin(), ids.community)).toMatchObject({ total: 27, nota: expect.stringMatching(/25 de 27/) });
    });
});

describe('visitas', () => {
    it('un residente que avisa una visita crea un pase; no queda como si ya hubiera entrado', async () => {
        expect([isToolAllowedForRole('register_visitor', 'resident'), isToolAllowedForRole('register_visitor', 'concierge')]).toEqual([false, true]);
        expect(await operations('register_visitor', { visitor_name: 'Ana', host_unit_id: ids.unit })).toHaveProperty('error');
        expect(db.inserts).toEqual([]);
        expect(requiredMutationTool('registra la visita de Ana para mañana', 'resident')).toBe('create_visit_invitation');
        expect(requiredMutationTool('registra la visita de Ana al 504', 'concierge')).toBe('register_visitor');
        expect(requiredMutationTool('mañana va a llegar Ana al 504', 'concierge')).toBeUndefined();
        expect(await operations('register_visitor', { visitor_name: 'Ana', host_unit_id: ids.unit }, concierge)).toMatchObject({ success: true });
    });
    it('el residente puede ver sus pases, con su estado, y solo los suyos', async () => {
        const pass = (row: Row) => ({ resident_id: ids.me, status: 'active', valid_from: '2026-12-31T12:00:00Z', valid_to: '2027-01-01T20:00:00Z', ...row });
        db.tables.qr_invitations = inCommunity([pass({ guest_name: 'Ana', created_at: '4' }), pass({ guest_name: 'Luis', created_at: '3', status: 'used', used_at: '2026-12-31T15:00:00Z' }),
            pass({ guest_name: 'Eva', created_at: '2', valid_to: '2026-12-31T20:00:00Z' }), pass({ guest_name: 'Ajena', resident_id: ids.other })]);
        const result = await operations('list_my_invitations');
        expect((result.pases as Row[]).map(row => [row.visita, row.estado])).toEqual([['Ana', 'vigente'], ['Luis', 'usado'], ['Eva', 'vencido']]);
        expect((TOOL_DEFINITIONS as ReadonlyArray<{ name: string }>).some(tool => tool.name === 'list_my_invitations')).toBe(true);
        expect([MUTATING_TOOLS.has('list_my_invitations'), isToolAllowedForRole('list_my_invitations', 'resident')]).toEqual([false, true]);
    });
    it('conserjería sabe cuántas visitas hay aunque la lista se corte', async () => {
        db.tables.visitor_logs = many(34, i => ({ id: `v${i}`, visitor_name: 'Visita', entry_time: '2027-01-01T12:00:00Z' }));
        expect(await listActiveVisitors(getSupabaseAdmin(), ids.community)).toMatchObject({ total: 34, nota: expect.stringMatching(/30 de 34/) });
    });
});

describe('agua', () => {
    const reading = (month: string, year: number, value: number, date: string) => ({ unit_id: ids.unit, month, year, reading_value: value, reading_date: date });
    it('el consumo es la diferencia entre lecturas, no lo que marca el medidor', async () => {
        db.tables.water_readings = inCommunity([reading('Noviembre', 2026, 1238.5, '2026-11-30'), reading('Diciembre', 2026, 1250, '2026-12-31')]);
        expect(await operations('get_water_consumption', { month: '2026-12' })).toMatchObject({ consumo_m3: 11.5, lectura_medidor_m3: 1250 });
        expect(await operations('get_water_consumption')).toMatchObject({ periodo: '2026-12', nota: expect.stringMatching(/Aún no hay lectura de 2027-01/) });
        expect(await operations('get_water_consumption', { month: '2026-11' })).toMatchObject({ consumo_m3: null, nota: expect.stringMatching(/primera lectura/) });
    });
    it('sin lecturas lo dice', async () => {
        expect(await operations('get_water_consumption')).toMatchObject({ consumo_m3: null, nota: expect.stringMatching(/todavía no tiene lecturas/) });
    });
});

describe('marketplace y votaciones', () => {
    it('busca en la descripción, sin tildes ni plural, y dice cuántas hay', async () => {
        db.tables.marketplace_items = [...inCommunity([{ id: 'b', title: 'Rodado 26', description: 'Bicicleta de montaña', status: 'available' }, { id: 's', title: 'Sillón', status: 'available' }]), ...many(18, i => ({ id: `x${i}`, title: 'Libro', status: 'available' }))];
        expect(await community('search_marketplace', { query: 'bicicletas' })).toMatchObject({ total: 1, items: [{ id: 'b' }] });
        expect(await community('search_marketplace', { query: 'sillon' })).toMatchObject({ total: 1, items: [{ id: 's' }] });
        expect(await community('search_marketplace')).toMatchObject({ total: 20, note: expect.stringMatching(/15 de 20/) });
    });
    it('dice "ya votaste" solo si es cierto', async () => {
        db.tables.polls = inCommunity([{ id: 'p', status: 'active', end_date: '2027-02-01' }]);
        db.tables.poll_options = [{ id: 'o', poll_id: 'p' }];
        const errorFor = async (message: string) => { db.rpcError = { message }; return (await community('vote_in_poll', { poll_id: 'p', option_id: 'o' })).error; };
        expect(await errorFor('ALREADY_VOTED')).toMatch(/Ya votaste/);
        expect(await errorFor('connection reset')).not.toMatch(/votaste/i);
    });
});

describe('solicitudes de servicio', () => {
    it('avisa si la lista se corta', async () => {
        db.tables.service_requests = many(23, i => ({ id: `s${i}`, status: 'pending', created_at: '2027-01-01' }));
        expect(await listServiceRequests(getSupabaseAdmin(), { id: ids.me, role: 'admin', communityId: ids.community, name: null })).toMatchObject({ nota: expect.stringMatching(/20 de 23/) });
    });
});

describe('una consulta que falla no es "no tienes nada"', () => {
    it.each([
        ['mis estacionamientos', 'parking_spots', () => rentals('get_my_parking')],
        ['mis bodegas', 'storage_rentals', () => myStorageForResident(getSupabaseAdmin(), ids.community, ids.me)],
        ['iniciativas', 'community_participation_requests', () => listCommunityInitiatives(getSupabaseAdmin(), { id: ids.me, role: 'resident', communityId: ids.community } as Parameters<typeof listCommunityInitiatives>[1])],
    ])('%s', async (_name, table, run) => {
        db.failing.add(table);
        expect(await run()).toHaveProperty('error');
    });
    it('no ofrece como libre un estacionamiento o una bodega cuya ocupación no pudo revisar', async () => {
        db.tables.parking_spots = inCommunity([{ id: 'spot', status: 'published' }]);
        db.tables.storage_units = inCommunity([{ id: 'bodega', status: 'published', owner_id: ids.other, monthly_rate: 1000 }]);
        db.failing = new Set(['parking_bookings', 'storage_rentals']);
        expect(await rentals('search_parking', { starts_at: '2027-01-02T12:00:00Z', ends_at: '2027-01-02T14:00:00Z' })).toHaveProperty('error');
        const supabase = getSupabaseAdmin();
        const withLte = { from: (table: string) => { const q = supabase.from(table) as unknown as Record<string, unknown>; q.lte = () => q; return q; } } as unknown as typeof supabase;
        expect(await searchStorageForResident(withLte, ids.community, ids.me, '2027-02-01', 2)).toHaveProperty('error');
    });
    it('los convenios no muestran cero interesados por una falla', async () => {
        db.tables.community_deals = inCommunity([{ id: 'd', status: 'gauging' }]);
        db.failing.add('community_deal_interests');
        expect(await listDealsForUser(getSupabaseAdmin(), ids.community, ids.me, false)).toHaveProperty('error');
    });
});

describe('preguntas cuyo dato cambia: se consultan siempre', () => {
    it('la deuda, aunque se pregunte con otras palabras', () => {
        for (const message of ['¿cuánto me toca pagar?', 'cuánto debo pagar', '¿cuánto tengo que pagar de gastos comunes?', 'cuándo vence el gasto común?', '¿cuándo vencen los gastos comunes?', 'qué debo?']) {
            expect(debtReadTool(message, resident), message).toBe('get_payment_status');
        }
        for (const message of ['qué debo hacer', '¿cuándo vence mi reserva?', '¿cuándo vence la votación?', 'cuánto tengo que pagar por el arriendo', 'paga mis gastos comunes', 'cuánto tengo que pagar por la bicicleta']) {
            expect(debtReadTool(message, resident), message).toBeUndefined();
        }
    });
    it('encomiendas, reclamos, pases y reservas propias', () => {
        const cases: [string, string | undefined][] = [
            ['¿tengo encomiendas?', 'get_pending_packages'], ['¿llegó mi paquete?', 'get_pending_packages'], ['¿cómo van mis reclamos?', 'list_my_claims'],
            ['¿qué pases tengo?', 'list_my_invitations'], ['¿qué reservas tengo?', 'list_community_agenda'], ['¿hay paquetes de arroz en oferta?', undefined],
            ['en mi caso, ¿qué dice la ley?', undefined], ['cancela mis reservas', undefined], ['mis reservas de estacionamiento', undefined], ['¿cómo hago un reclamo?', undefined],
        ];
        for (const [message, tool] of cases) expect(ownStatusReadTool(message, resident), message).toBe(tool);
        expect(ownStatusReadTool('¿hay encomiendas pendientes?', concierge)).toBeUndefined();
    });
    it('el aviso a la administración usa el mes de Chile', async () => {
        vi.setSystemTime(new Date('2027-02-01T01:00:00Z')); // 31 de enero, 22:00 en Chile
        db.tables.expenses = inCommunity([{ unit_id: ids.unit, status: 'pending' }]);
        expect(await getProactiveContext(admin as Parameters<typeof getProactiveContext>[0])).toContain('2027-01');
    });
});
