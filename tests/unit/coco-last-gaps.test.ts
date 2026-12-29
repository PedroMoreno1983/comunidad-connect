/**
 * Las acciones que a CoCo le faltaban (29-12-2026): pases QR, salida de visitas,
 * encomiendas retiradas, muro, cuentas personales, boletas por correo,
 * embarcaciones, acceso a otro condominio y técnicos para cuentas personales.
 * CoCo usa service role: estos tests vigilan que cada consulta quede acotada a
 * la comunidad o al titular.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const libs = vi.hoisted(() => ({
    listResidentAccounts: vi.fn(), createResidentAccount: vi.fn(), updateResidentAccount: vi.fn(),
    listInbox: vi.fn(), registerInboundBill: vi.fn(), requestPersonalTechnician: vi.fn(), personalTechnicianDecision: vi.fn(),
}));
vi.mock('@/lib/utilities/residentAccounts', async original => ({ ...await original<object>(), listResidentAccounts: libs.listResidentAccounts, createResidentAccount: libs.createResidentAccount, updateResidentAccount: libs.updateResidentAccount }));
vi.mock('@/lib/finance/billsInbox', async original => ({ ...await original<object>(), listInbox: libs.listInbox, registerInboundBill: libs.registerInboundBill }));
vi.mock('@/lib/services/personalTechnicianJobs', async original => ({ ...await original<object>(), requestPersonalTechnician: libs.requestPersonalTechnician, personalTechnicianDecision: libs.personalTechnicianDecision }));

import { commentSocialPost, createVisitInvitation, listSocialPosts, markPackagePickedUp, registerVisitorExit } from '@/lib/coco/accessTools';
import { requiredMutationTool } from '@/lib/coco/agent';
import { decidePersonalTechnicianJob, listMyUtilityAccounts, registerInboundBillForAdmin, registerUtilityAccount, requestPersonalTechnicianForUser, updateUtilityAccount } from '@/lib/coco/householdTools';
import { listExternalParkingCommunities, requestParkingAccess } from '@/lib/coco/parkingExtraTools';
import { MUTATING_TOOLS, describePendingAction, isToolAllowedForRole } from '@/lib/coco/tools';
import { chileTodayISO } from '@/lib/agent-center/chileDate';

type Row = Record<string, unknown>;
const COMUNIDAD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const YO = 'cccccccc-cccc-4ccc-accc-cccccccccccc';
const ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const error = (result: unknown) => (result as Row).error;

function fakeDb(tables: Record<string, Row[]>, rpcError: { message: string } | null = null) {
    const calls: { table: string; op: string; filters: [string, unknown][]; values?: Row }[] = [];
    const rpcs: { fn: string; args: Row }[] = [];
    const from = (table: string) => {
        const call = { table, op: 'select', filters: [] as [string, unknown][], values: undefined as Row | undefined };
        calls.push(call);
        const rows = () => tables[table] ?? [];
        const b: Record<string, unknown> = {};
        for (const m of ['eq', 'is', 'ilike', 'neq']) b[m] = (col: string, val: unknown) => { call.filters.push([col, val]); return b; };
        for (const m of ['select', 'limit', 'order', 'in']) b[m] = () => b;
        b.update = (values: Row) => { call.op = 'update'; call.values = values; return b; };
        b.insert = (values: Row) => { call.op = 'insert'; call.values = values; return b; };
        b.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
        b.single = async () => ({ data: { id: ID }, error: null });
        b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(ok);
        return b;
    };
    const rpc = async (fn: string, args: Row) => { rpcs.push({ fn, args }); return { data: ID, error: rpcError }; };
    return { db: { from, rpc } as unknown as SupabaseClient, calls, rpcs };
}

beforeEach(() => { Object.values(libs).forEach(mock => mock.mockReset()); });

describe('permisos y confirmación', () => {
    const writes = ['create_visit_invitation', 'register_visitor_exit', 'mark_package_picked_up', 'comment_social_post', 'register_boat', 'register_utility_account',
        'update_utility_account', 'register_inbound_bill', 'request_parking_access', 'request_personal_technician', 'decide_technician_quote'];
    it('todas las que escriben piden confirmación con un texto propio', () => {
        for (const tool of writes) {
            expect(MUTATING_TOOLS.has(tool)).toBe(true);
            expect(describePendingAction(tool, {}).title).not.toBe(tool);
        }
    });
    it('portería es del personal; las boletas, de la administración; los pases, del residente', () => {
        for (const tool of ['list_active_visitors', 'register_visitor_exit', 'mark_package_picked_up']) {
            expect([isToolAllowedForRole(tool, 'resident'), isToolAllowedForRole(tool, 'concierge')]).toEqual([false, true]);
        }
        for (const tool of ['list_inbound_bills', 'register_inbound_bill']) {
            expect([isToolAllowedForRole(tool, 'resident'), isToolAllowedForRole(tool, 'concierge'), isToolAllowedForRole(tool, 'admin')]).toEqual([false, false, true]);
        }
        expect([isToolAllowedForRole('create_visit_invitation', 'resident'), isToolAllowedForRole('create_visit_invitation', 'admin')]).toEqual([true, false]);
    });
    it('marcar pagada deja claro que no paga', () => {
        expect(describePendingAction('update_utility_account', { account_name: 'Luz Enel', paid: true }).summary).toMatch(/no paga/);
    });
    it('una salida, un retiro o un comentario no fuerzan la herramienta de registro', () => {
        expect(requiredMutationTool('registra la salida de la visita de Juan', 'concierge')).toBeUndefined();
        expect(requiredMutationTool('registra que salió la visita', 'concierge')).toBeUndefined();
        expect(requiredMutationTool('registra que retiraron el paquete del 504', 'concierge')).toBeUndefined();
        expect(requiredMutationTool('publica un comentario en el muro', 'resident')).toBeUndefined();
        expect(requiredMutationTool('registra una visita para el 504', 'concierge')).toBe('register_visitor');
        expect(requiredMutationTool('registra un paquete para el 504', 'concierge')).toBe('register_package');
    });
});

describe('pase QR', () => {
    const actor = { id: YO, communityId: COMUNIDAD, unitId: ID };
    const now = new Date('2026-12-29T18:00:00Z');
    it('hoy vale 24 horas y queda a nombre del residente', async () => {
        const { db, calls } = fakeDb({});
        const result = await createVisitInvitation(db, actor, { guest_name: 'Ana', guest_document: '12.345.678-9', resident_id: 'otro' }, now) as Row;
        expect(result.code).toMatch(/^INV-[0-9A-F]{8}$/);
        expect(calls[0].values).toMatchObject({ community_id: COMUNIDAD, resident_id: YO, unit_id: ID, valid_from: now.toISOString(), valid_to: '2026-12-30T18:00:00.000Z' });
    });
    it('otro día vale ese día de Chile, en verano y en invierno', async () => {
        const { db, calls } = fakeDb({});
        await createVisitInvitation(db, actor, { guest_name: 'Ana', guest_document: '1234', visit_date: '2027-01-02' }, now);
        await createVisitInvitation(db, actor, { guest_name: 'Ana', guest_document: '1234', visit_date: '2026-07-11' }, new Date('2026-07-01T15:00:00Z'));
        expect(calls.map(call => [call.values?.valid_from, call.values?.valid_to])).toEqual([
            ['2027-01-02T03:00:00.000Z', '2027-01-03T03:00:00.000Z'], ['2026-07-11T04:00:00.000Z', '2026-07-12T04:00:00.000Z'],
        ]);
        const pass = await createVisitInvitation(db, actor, { guest_name: 'Ana', guest_document: '1234', visit_date: '2027-01-02' }, now) as Row;
        expect(pass.message).toMatch(/todo el sábado,? 2 de enero/);
    });
    it('sin documento, con fecha pasada, inexistente o lejana no crea nada', async () => {
        const { db, calls } = fakeDb({});
        for (const input of [{ guest_name: 'Ana' }, ...['2026-12-01', '2027-02-30', '2027-12-01'].map(visit_date => ({ guest_name: 'Ana', guest_document: '1234', visit_date }))]) {
            expect(error(await createVisitInvitation(db, actor, input, now))).toBeTruthy();
        }
        expect(calls).toHaveLength(0);
    });
});

describe('portería y muro', () => {
    it('la salida se busca y se escribe solo en la comunidad y sin salida previa', async () => {
        const { db, calls } = fakeDb({ visitor_logs: [{ id: ID, visitor_name: 'Juan', entry_time: '2026-12-29T12:00:00Z' }] });
        expect(await registerVisitorExit(db, COMUNIDAD, { visitor_name: 'Juan' })).toMatchObject({ success: true });
        for (const call of calls) expect(call.filters).toEqual(expect.arrayContaining([['community_id', COMUNIDAD], ['exit_time', null]]));
    });
    it('con dos visitas parecidas pregunta y no escribe', async () => {
        const { db, calls } = fakeDb({ visitor_logs: [{ id: ID, visitor_name: 'Juan A' }, { id: YO, visitor_name: 'Juan B' }] });
        expect((await registerVisitorExit(db, COMUNIDAD, { visitor_name: 'Juan' }) as Row).visitas).toHaveLength(2);
        expect(calls.some(call => call.op === 'update')).toBe(false);
    });
    it('una encomienda de otra comunidad o ya retirada no se marca', async () => {
        const { db, calls } = fakeDb({ packages: [] });
        expect(error(await markPackagePickedUp(db, COMUNIDAD, { package_id: ID }))).toMatch(/No encontré/);
        expect(calls[0].filters).toEqual(expect.arrayContaining([['community_id', COMUNIDAD], ['status', 'pending']]));
    });
    it('solo se lee y comenta el muro propio', async () => {
        const ajeno = fakeDb({ social_posts: [] });
        await listSocialPosts(ajeno.db, COMUNIDAD);
        expect(error(await commentSocialPost(ajeno.db, COMUNIDAD, YO, { post_id: ID, content: 'Hola' }))).toBeTruthy();
        for (const call of ajeno.calls) expect(call.filters).toContainEqual(['profiles.community_id', COMUNIDAD]);
        expect(ajeno.calls.some(call => call.op === 'insert')).toBe(false);
        const propio = fakeDb({ social_posts: [{ id: ID }] });
        await commentSocialPost(propio.db, COMUNIDAD, YO, { post_id: ID, content: ' Hola ', author_id: 'otro' });
        expect(propio.calls.find(call => call.op === 'insert')?.values).toEqual({ post_id: ID, author_id: YO, community_id: COMUNIDAD, content: 'Hola' });
    });
});

describe('cuentas personales', () => {
    const account = { id: ID, service: 'electricity', provider: 'enel', customerNumber: '123456789', alias: '', dueDay: 5, remindersEnabled: true, lastPaidPeriod: null, billDueDate: '2099-01-05', billAmount: 30000, billPeriod: null, lastPaidBillDueDate: null, paymentHistory: [] };
    it('la lista no entrega el número de cliente completo', async () => {
        libs.listResidentAccounts.mockResolvedValue([account]);
        const result = JSON.stringify(await listMyUtilityAccounts(YO));
        expect(libs.listResidentAccounts).toHaveBeenCalledWith(YO);
        expect(result).toContain('6789');
        expect(result).not.toContain('123456789');
    });
    it('registra con la empresa del servicio; sin reconocerla, pregunta', async () => {
        libs.createResidentAccount.mockResolvedValue(account);
        await registerUtilityAccount(YO, { service: 'electricity', company: 'Enel', customer_number: '123456789' });
        await registerUtilityAccount(YO, { service: 'mobile', company: 'VTR', customer_number: '1-9' });
        expect(libs.createResidentAccount.mock.calls.map(([user, body]) => [user, body.provider])).toEqual([[YO, 'enel'], [YO, 'vtr-movil']]);
        expect((await registerUtilityAccount(YO, { service: 'gas', company: 'Acme', customer_number: '1' }) as Row).empresas).toContain('Metrogas');
        expect(libs.createResidentAccount).toHaveBeenCalledTimes(2);
    });
    it('marca la boleta con fecha o el mes, igual que la pantalla', async () => {
        libs.updateResidentAccount.mockResolvedValue(account);
        libs.listResidentAccounts.mockResolvedValue([account]);
        await updateUtilityAccount(YO, { account_id: ID, paid: true });
        libs.listResidentAccounts.mockResolvedValue([{ ...account, billDueDate: null, billAmount: null, dueDay: null }]);
        await updateUtilityAccount(YO, { account_id: ID, paid: true });
        expect(libs.updateResidentAccount.mock.calls).toEqual([[YO, ID, { paidBillDueDate: '2099-01-05' }], [YO, ID, { paidPeriod: chileTodayISO().slice(0, 7) }]]);
    });
    it('una cuenta ajena, un cambio vacío o una boleta nueva junto al pago no escriben', async () => {
        libs.listResidentAccounts.mockResolvedValue([account]);
        for (const input of [{ account_id: YO, paid: true }, { account_id: ID }, { account_id: ID, paid: true, bill_amount: 5 }, { account_id: ID, paid: false }]) {
            expect(error(await updateUtilityAccount(YO, input))).toBeTruthy();
        }
        expect(libs.updateResidentAccount).not.toHaveBeenCalled();
    });
});

describe('boletas de la comunidad', () => {
    it('solo registra una pendiente de esta comunidad, con lo que se confirmó', async () => {
        libs.listInbox.mockResolvedValue({ address: null, items: [{ id: ID, status: 'pending', draft: { category: 'water', provider: 'Esval', suggestedProrateMethod: 'equal' } }] });
        libs.registerInboundBill.mockResolvedValue({ id: 'g1', label: 'Agua', amount: 1000, month: '2026-12' });
        expect(error(await registerInboundBillForAdmin(COMUNIDAD, YO, { bill_id: YO, label: 'x', amount: 1, month: '2026-12' }))).toBeTruthy();
        expect(await registerInboundBillForAdmin(COMUNIDAD, YO, { bill_id: ID, label: 'Agua', amount: 1000, month: '2026-12' })).toMatchObject({ success: true });
        expect(libs.registerInboundBill.mock.calls).toEqual([[COMUNIDAD, YO, ID, { month: '2026-12', label: 'Agua', amount: 1000, category: 'water', provider: 'Esval', prorateMethod: 'equal' }]]);
    });
});

describe('acceso a otro condominio', () => {
    it('agrupa los cupos por condominio con el estado de mi solicitud', async () => {
        const spot = { community_id: ID, communities: { name: 'Torre Sur', address: 'Calle 1' } };
        const { db } = fakeDb({ parking_spots: [{ ...spot, hourly_rate: 2000 }, { ...spot, hourly_rate: 1500 }], parking_drivers: [{ id: 'd1' }], parking_community_access: [{ community_id: ID, status: 'pending' }] });
        expect((await listExternalParkingCommunities(db, COMUNIDAD, YO) as Row).condominios).toEqual([
            { community_id: ID, nombre: 'Torre Sur', direccion: 'Calle 1', cupos: 2, desde_por_hora: 1500, mi_acceso: 'en revisión' }]);
    });
    it('pide con el perfil autenticado y muestra el rechazo de la base', async () => {
        const { db, rpcs } = fakeDb({}, { message: 'Registra tu vehículo antes de solicitar acceso' });
        expect(error(await requestParkingAccess(db, YO, { community_id: ID, p_user_id: 'otro' }))).toMatch(/vehículo/);
        expect(rpcs).toEqual([{ fn: 'coco_request_parking_community_access', args: { p_user_id: YO, p_community_id: ID, p_message: '' } }]);
    });
});

describe('técnicos para cuentas personales', () => {
    const auth = (confirmed: string | null) => ({ auth: { admin: { getUserById: async () => ({ data: { user: { email_confirmed_at: confirmed } }, error: null }) } } }) as unknown as SupabaseClient;
    const input = { provider_id: ID, commune: 'Ñuñoa', description: 'Cambiar una llave', preferred_date: '2027-01-05', preferred_time: '10:00', phone: '9 1234 5678' };
    it('sin permiso para compartir el teléfono no se pide nada', async () => {
        expect(error(await requestPersonalTechnicianForUser(auth('x'), YO, input))).toMatch(/autoriza/);
        expect(libs.requestPersonalTechnician).not.toHaveBeenCalled();
    });
    it('usa el correo confirmado de la cuenta y normaliza el celular', async () => {
        libs.requestPersonalTechnician.mockResolvedValue({ id: ID, providerName: 'Luis' });
        await requestPersonalTechnicianForUser(auth(null), YO, { ...input, share_phone_on_hire: true });
        expect(libs.requestPersonalTechnician).toHaveBeenCalledWith(YO, false, expect.objectContaining({ phone: '+56912345678', sharePhoneOnHire: true }));
    });
    it('contratar envía el monto que se confirmó', async () => {
        libs.personalTechnicianDecision.mockResolvedValue({ id: ID, status: 'hired', providerName: 'Luis', quoteAmountClp: 45000, quoteDate: '2027-01-05', quoteTime: '10:00' });
        expect((await decidePersonalTechnicianJob(YO, { job_id: ID, decision: 'hire', quote_amount: 45000 }) as Row).message).toMatch(/45\.000/);
        expect(libs.personalTechnicianDecision).toHaveBeenCalledWith(YO, { id: ID, action: 'hire', acceptQuote: true, amountClp: 45000 });
    });
});
