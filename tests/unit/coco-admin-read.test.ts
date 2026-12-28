import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { answerAdminQuery, maintenanceContext, splitMaintenanceQuestion } from '@/lib/coco/adminRead';
import { GET } from '@/app/api/admin/finance-report/pdf/route';

const { profile, report, tables } = vi.hoisted(() => ({
    profile: vi.fn(), report: vi.fn(),
    tables: {} as Record<string, unknown[]>,
}));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: profile }));
vi.mock('@/lib/finance/reportingService', () => ({ getMonthlyReport: report, getReserveFund: () => ({ balance: 8000 }) }));
vi.mock('@/lib/finance/collectionService', () => ({
    getCommunityBalances: () => ({ totalOverdue: 22000, unitsOverdue: 1, totalDebt: 28000, unitsWithDebt: 2, units: [{ label: 'Z-201' }] }),
    getUnitStatement: (c: string, id: string) => {
        expect([c, id]).toEqual(['demo', 'unit']);
        return { balance: 11000, overdueAmount: 11000, entries: [
            { kind: 'payment', amount: -9000, date: '2026-04-03', month: '2026-03', reference: 'privado' },
        ], chargeBalances: [9000, 11000].map((amount, i) => ({ amount, kind: 'gasto_comun', month: '2026-0' + (i + 3), outstandingAmount: i * amount })) };
    },
}));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({ from(table: string) {
        let scoped = false;
        let data = tables[table] || [];
        return {
            select() { return this; }, order() { return this; }, in() { return this; }, gte() { return this; }, lt() { return this; },
            eq(key: string, value: string) {
                if (key === 'community_id') scoped = value === 'demo';
                if (key === 'month') data = data.filter(row => (row as { month: string }).month === value);
                return this;
            },
            then(resolve: (v: unknown) => void) {
                resolve({ data, count: data.length, error: !scoped });
            },
        };
    } }),
}));
report.mockImplementation((c, month) => {
    expect(c).toBe('demo');
    const total = month === '2026-03' ? 9000 : 11000;
    return { month, expenses: { total, byCategory: [{ category: 'Mantención', total }] },
        charged: { total, gastoComun: total, otherCharges: 0 }, collected: { total: 9000 },
        collectionRate: 82, result: 9000 - total, reserveFund: { contributions: 0, withdrawals: 0, balance: 0 } };
});
tables.units = [{ id: 'unit', number: 'Z-201', tower: 'Z' }];
tables.expenses = [9000, 11000].map((amount, i) => ({ month: '2026-0' + (i + 3), amount, unit_id: 'unit', status: i ? 'pending' : 'paid' }));
tables.community_expenses = tables.expenses;
const ask = (q: string) => answerAdminQuery('demo', q);
describe('Lecturas administrativas de CoCo', () => {
    it('separa caja, mora, deuda y reserva sin identificar unidades', async () => {
        const reply = await ask('Solo totales de deuda vencida y fondo de reserva');
        expect(reply).toContain('$22.000');
        expect(reply).toContain('$28.000');
        expect(reply).toContain('$8.000');
        expect(reply).not.toContain('Z-201');
    });
    it('consulta cartola y asignación del abono', async () => {
        const reply = await ask('¿Qué pagó Z-201 en abril de 2026?');
        expect(reply).toContain('2026-04-03');
        expect(reply).toContain('marzo 2026');
        expect(reply).toContain('$2.000');
        expect(reply).not.toContain('privado');
    });
    it('agrupa cuotas por unidad y distingue documentos ausentes', async () => {
        const reply = await ask('¿Por qué subió el gasto común entre marzo y abril de 2026?');
        expect(reply).toContain('1 unidad · $9.000 → $11.000');
        expect(reply).toContain('22,2%');
        expect(reply).toContain('No hay facturas');
    });
    it('separa porcentajes y caja', async () => {
        const reply = await ask('Cuotas pagadas y rendición de abril 2026');
        expect(reply).toContain('(0%)');
        expect(reply).toContain('82%');
        expect(reply).toContain('-$2.000');
    });
    it('rechaza totales inconsistentes', async () => {
        expect(await ask('Egresos de febrero 2026')).toContain('No pude comprobar');
    });
    it('cuenta vencidas y opciones con cero votos', async () => {
        tables.polls = [{ title: 'Prueba', status: 'active', end_date: '2020-01-01', vote_count: [{ count: 3 }],
            poll_options: [{ text: 'Verde', option_count: [{ count: 0 }] }] }];
        const reply = await ask('Votaciones abiertas y cerradas, opciones de «Prueba»');
        expect(reply).toContain('0 abiertas, 1 cerradas y 3 votos');
        expect(reply).toContain('Verde · 0');
    });
    it('asocia actas por día chileno y comunidad', async () => {
        tables.assemblies = [{ id: 'a', scheduled_at: '2026-04-20T01:00:00Z' }];
        tables.assembly_minutes = [{ assembly_id: 'a', signed_at: null }, { assembly_id: 'b', signed_at: '2026-04-20' }];
        expect(await ask('¿Hay acta del 19 de abril de 2026?')).toContain('Actas vinculadas · 1, de ellas 0');
    });
    it('conserva el flujo de propuestas y no consulta sin comunidad', async () => {
        expect(await ask('Crea una votación de resultados')).toBeNull();
        expect(await answerAdminQuery('', 'deuda total')).toBeNull();
    });
    it('verifica tareas incluso si la pregunta necesita historial del hilo', async () => {
        expect(splitMaintenanceQuestion('¿Qué dijimos? ¿Hay algún pendiente formal de mantención? Sin cambios.')).toBe('¿Qué dijimos?   Sin cambios.');
        expect(splitMaintenanceQuestion('¿Hay alguna tarea de mantención?')).toBeNull();
        expect(await maintenanceContext('demo', '¿Hay tareas pendientes de mantención?')).toContain('No hay tareas');
        tables.maintenance_tasks = [{ status: 'pending' }];
        expect(await maintenanceContext('demo', 'En este hilo, ¿hay pendientes de mantención?')).toContain('1 pendientes');
        expect(await maintenanceContext('demo', '¿Qué fecha dije?')).toBe('');
    });
    it('ofrece enlace directo para el período elegido', async () => {
        expect(await ask('PDF de rendición de abril de 2026')).toContain('/api/admin/finance-report/pdf?month=2026-04');
    });
});
describe('Rendición privada', () => {
    const request = (month = '2026-04') => GET(new Request('https://example.org/?community_id=otra&month=' + month));
    it('comprueba identidad, rol y período', async () => {
        profile.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: 'resident', community_id: 'demo' })
            .mockResolvedValueOnce({ role: 'admin', community_id: 'demo' });
        expect((await request()).status).toBe(401);
        expect((await request()).status).toBe(403);
        expect((await request('2026-13')).status).toBe(400);
    });
    it('genera un PDF válido en la comunidad autenticada', async () => {
        profile.mockResolvedValueOnce({ role: 'admin', community_id: 'demo' });
        const result = await request();
        expect(result.headers.get('Cache-Control')).toContain('no-store');
        expect((await PDFDocument.load(await result.arrayBuffer())).getPageCount()).toBe(1);
    });
});
