/**
 * Servicios básicos (18-11-2026): boletas compartidas de la administración y
 * cuentas personales privadas del residente.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/supabaseAdmin', () => ({ getSupabaseAdmin: () => { throw new Error('sin base en tests'); } }));

import {
    UTILITY_PROVIDERS, UTILITY_SERVICES, daysBetween, matchUtilityProvider, nextDueDate, normalizeCustomerNumber, utilityAmountWarning,
} from '@/lib/utilities/providers';
import { buildUtilityEmailReminders, buildUtilityReminders, type UtilityReminderAccount } from '@/lib/utilities/reminders';
import { compareBillCycles, currentBillCycle, summarizeBillCycles } from '@/lib/utilities/billCycle';
import { nextPaymentHistory, validateAccountInput } from '@/lib/utilities/residentAccounts';
import { parseUtilityFields } from '@/lib/finance/expenseDocumentExtractor';

describe('catálogo de empresas', () => {
    it('cada empresa tiene un portal https y un servicio válido', () => {
        for (const provider of UTILITY_PROVIDERS) {
            expect(provider.payUrl.startsWith('https://')).toBe(true);
            expect(UTILITY_SERVICES).toContain(provider.service);
        }
        expect(new Set(UTILITY_PROVIDERS.map(item => item.id)).size).toBe(UTILITY_PROVIDERS.length);
        expect(new Set(UTILITY_PROVIDERS.map(item => item.service))).toEqual(
            new Set(['electricity', 'water', 'gas', 'internet', 'highway', 'mobile']),
        );
    });

    it('reconoce la empresa por el nombre largo de la boleta', () => {
        expect(matchUtilityProvider('ENEL DISTRIBUCIÓN CHILE S.A.')?.id).toBe('enel');
        expect(matchUtilityProvider('Aguas Andinas S.A.')?.service).toBe('water');
        expect(matchUtilityProvider('Constructora XYZ')).toBeUndefined();
        expect(matchUtilityProvider('Movistar Hogar')).toBeUndefined();
    });

    it('normaliza el n° de cliente para detectar la misma cuenta', () => {
        expect(normalizeCustomerNumber(' 12.345.678-9 ')).toBe('12345678-9');
        expect(normalizeCustomerNumber('abc 123')).toBe('ABC123');
    });
});

describe('vencimientos', () => {
    it('el próximo vencimiento es este mes si no ha pasado, si no el siguiente', () => {
        expect(nextDueDate(25, '2026-11-18')).toBe('2026-11-25');
        expect(nextDueDate(10, '2026-11-18')).toBe('2026-12-10');
        expect(nextDueDate(5, '2026-12-20')).toBe('2027-01-05');
    });

    it('un día 31 en un mes corto vence el último día', () => {
        expect(nextDueDate(31, '2026-11-18')).toBe('2026-11-30');
        expect(nextDueDate(31, '2027-02-01')).toBe('2027-02-28');
    });

    it('cuenta días entre fechas civiles', () => {
        expect(daysBetween('2026-11-18', '2026-11-21')).toBe(3);
        expect(daysBetween('2026-11-18', '2026-11-18')).toBe(0);
    });
});

describe('avisos de vencimiento', () => {
    const account: UtilityReminderAccount = {
        id: 'acc-1', userId: 'user-1', communityId: 'com-1', service: 'electricity', provider: 'enel', dueDay: 21, lastPaidPeriod: null,
    };

    it('avisa 3 días antes y el mismo día, y no otros días', () => {
        expect(buildUtilityReminders([account], '2026-11-18')).toHaveLength(1);
        expect(buildUtilityReminders([account], '2026-11-21')[0].title).toBe('Recordatorio estimado: cuenta de luz');
        expect(buildUtilityReminders([account], '2026-11-19')).toHaveLength(0);
    });

    it('no avisa si la cuenta ya está marcada como pagada ese mes', () => {
        expect(buildUtilityReminders([{ ...account, lastPaidPeriod: '2026-11' }], '2026-11-18')).toHaveLength(0);
        expect(buildUtilityReminders([{ ...account, lastPaidPeriod: '2026-10' }], '2026-11-18')).toHaveLength(1);
    });

    it('usa la fecha de la boleta y separa los avisos estimados de los vencimientos registrados', () => {
        const dated = { ...account, billDueDate: '2026-11-25', dueDay: 21 };
        expect(buildUtilityReminders([dated], '2026-11-22')).toHaveLength(1);
        expect(buildUtilityReminders([{ ...dated, lastPaidBillDueDate: '2026-11-25' }], '2026-11-25')).toHaveLength(0);
        // Boleta impaga de hace más de 20 días: avisa el ciclo siguiente (21-dic), no se queda pegada.
        expect(buildUtilityReminders([dated], '2026-12-18')[0].body).toContain('fecha estimada: 21');
        // Boleta pagada: el mes siguiente vuelve a avisar.
        expect(buildUtilityReminders([{ ...dated, lastPaidBillDueDate: '2026-11-25' }], '2026-12-18')).toHaveLength(1);
    });

    it('sin comunidad no hay aviso en la app: va por correo y una sola vez', () => {
        const personal = { ...account, communityId: null, email: 'persona@example.com' };
        expect(buildUtilityReminders([personal], '2026-11-18')).toHaveLength(0);
        const [email] = buildUtilityEmailReminders([personal], '2026-11-18');
        expect(email.key).toBe('2026-11-21:3');
        expect(buildUtilityEmailReminders([{ ...personal, lastEmailReminder: email.key }], '2026-11-18')).toHaveLength(0);
        expect(buildUtilityEmailReminders([{ ...personal, email: null }], '2026-11-18')).toHaveLength(0);
        // Sin correo en la cuenta no hay a quién escribir.
        expect(buildUtilityEmailReminders([account], '2026-11-18')).toHaveLength(0);
    });

    it('con comunidad pero sin push también va por correo; con push basta la app', () => {
        const member = { ...account, email: 'vecina@example.com' };
        expect(buildUtilityReminders([member], '2026-11-18')).toHaveLength(1);
        expect(buildUtilityEmailReminders([member], '2026-11-18')).toHaveLength(1);
        expect(buildUtilityEmailReminders([{ ...member, hasPush: false }], '2026-11-18')).toHaveLength(1);
        expect(buildUtilityEmailReminders([{ ...member, hasPush: true }], '2026-11-18')).toHaveLength(0);
        // Sin comunidad el push no basta: no hay aviso en la app que empujar.
        expect(buildUtilityEmailReminders([{ ...member, communityId: null, hasPush: true }], '2026-11-18')).toHaveLength(1);
    });

    it('el id del aviso es estable: correr el cron dos veces no duplica', () => {
        const first = buildUtilityReminders([account], '2026-11-18')[0];
        const second = buildUtilityReminders([account], '2026-11-18')[0];
        expect(first.id).toBe(second.id);
        expect(first.link).toBe('/resident/servicios');
        expect(first.body).not.toContain('$');
    });
});

describe('ciclo de la cuenta', () => {
    const base = { dueDay: null, lastPaidPeriod: null };

    it('la boleta manda mientras está vigente', () => {
        const cycle = currentBillCycle({ ...base, billDueDate: '2026-12-10', billAmount: 30_000 }, '2026-12-08');
        expect(cycle).toMatchObject({ source: 'bill', days: 2, amount: 30_000, state: 'soon' });
        expect(currentBillCycle({ ...base, billDueDate: '2026-12-10' }, '2026-12-15')).toMatchObject({ source: 'bill', state: 'overdue' });
    });

    it('pagada y vencida, pasa al mes siguiente usando el día de la boleta', () => {
        const cycle = currentBillCycle({ ...base, billDueDate: '2026-12-10', billAmount: 30_000, lastPaidBillDueDate: '2026-12-10' }, '2026-12-11');
        expect(cycle).toMatchObject({ source: 'day', dueDate: '2027-01-10', paid: false, amount: null, lastAmount: 30_000 });
    });

    it('mantiene el monto y el vencimiento registrado después de 20 días impaga', () => {
        const cycle = currentBillCycle({ ...base, dueDay: 12, billDueDate: '2026-11-12', billAmount: 12_000 }, '2026-12-03');
        expect(cycle).toMatchObject({ source: 'bill', state: 'overdue', dueDate: '2026-11-12', amount: 12_000, paid: false });
        expect(summarizeBillCycles([{ cycle }])).toMatchObject({ pending: 1, total: 12_000, overdue: 1, undated: 0 });
    });

    it('cuenta la boleta sin fecha y no confunde una estimación con otra deuda', () => {
        const bill = currentBillCycle({ ...base, dueDay: 10, billAmount: 12_000 }, '2026-12-03');
        const estimate = currentBillCycle({ ...base, dueDay: 15 }, '2026-12-03');
        expect(bill).toMatchObject({ source: 'bill', dueDate: null, state: 'undated', amount: 12_000, period: null, paid: false });
        expect(summarizeBillCycles([{ cycle: bill }, { cycle: estimate }])).toMatchObject({
            pending: 1, total: 12_000, undated: 1, overdue: 0, next: { cycle: { source: 'day' } },
        });
        expect(summarizeBillCycles([{ cycle: estimate }])).toMatchObject({ pending: 0, total: 0 });
    });

    it('identifica una boleta sin vencimiento marcada por su período registrado', () => {
        const cycle = currentBillCycle({ ...base, billAmount: 12_000, billPeriod: '2026-11', lastPaidPeriod: '2026-11' }, '2026-12-03');
        expect(cycle).toMatchObject({ source: 'bill', dueDate: null, state: 'paid', period: '2026-11' });
        expect(summarizeBillCycles([{ cycle }])).toMatchObject({ pending: 0, total: 0 });
    });

    it('ordena vencidas primero y pagadas al final', () => {
        const overdue = currentBillCycle({ ...base, billDueDate: '2026-12-01' }, '2026-12-05');
        const soon = currentBillCycle({ ...base, dueDay: 7 }, '2026-12-05');
        const paid = currentBillCycle({ ...base, dueDay: 6, lastPaidPeriod: '2026-12' }, '2026-12-05');
        expect([paid, soon, overdue].sort(compareBillCycles)).toEqual([overdue, soon, paid]);
    });
});

describe('historial de pagos', () => {
    const now = new Date('2026-12-01T12:00:00Z');

    it('agrega al inicio sin duplicar el mes y deshacer lo quita', () => {
        const first = nextPaymentHistory([], { period: '2026-11', paid: true, dueDate: '2026-11-25', amount: 20_000 }, now);
        const again = nextPaymentHistory(first, { period: '2026-11', paid: true, dueDate: '2026-11-25', amount: 20_000 }, now);
        expect(again).toHaveLength(1);
        expect(nextPaymentHistory(again, { period: '2026-11', paid: false, dueDate: null, amount: null })).toEqual([]);
    });

    it('guarda como máximo 12 pagos', () => {
        let history = nextPaymentHistory([], { period: '2025-01', paid: true, dueDate: null, amount: null }, now);
        for (let month = 2; month <= 14; month++) {
            const year = 2025 + Math.floor((month - 1) / 12);
            const period = `${year}-${String(((month - 1) % 12) + 1).padStart(2, '0')}`;
            history = nextPaymentHistory(history, { period, paid: true, dueDate: null, amount: null }, now);
        }
        expect(history).toHaveLength(12);
        expect(history[0].period).toBe('2026-02');
    });
});

describe('boletas compartidas', () => {
    it('lee los datos de boleta de la respuesta de la IA', () => {
        expect(parseUtilityFields({ customerNumber: '123.456-7', servicePeriod: '2026-10', dueDate: '2026-11-25', consumptionValue: '1.234,5', consumptionUnit: 'kWh' }))
            .toEqual({ customerNumber: '123456-7', servicePeriod: '2026-10', dueDate: '2026-11-25', consumptionValue: 1234.5, consumptionUnit: 'kWh' });
        expect(parseUtilityFields({ customerNumber: '', servicePeriod: '2026-10' })).toBeUndefined();
        expect(parseUtilityFields({ customerNumber: '9', servicePeriod: 'octubre', dueDate: '25/11/2026' }))
            .toMatchObject({ servicePeriod: '', dueDate: '' });
    });

    it('avisa si el monto se aleja más de 40% de la boleta anterior', () => {
        expect(utilityAmountWarning(150_000, { amount: 100_000, period: '2026-09' })).toContain('sube 50%');
        expect(utilityAmountWarning(50_000, { amount: 100_000, period: '2026-09' })).toContain('baja 50%');
        expect(utilityAmountWarning(120_000, { amount: 100_000, period: '2026-09' })).toBeNull();
        expect(utilityAmountWarning(120_000, null)).toBeNull();
    });
});

describe('cuentas personales', () => {
    it('valida empresa, servicio y número', () => {
        expect(validateAccountInput({ provider: 'sin-tag', customerNumber: ' AB-CD-12 ' }))
            .toMatchObject({ service: 'highway', customer_number: 'AB-CD-12' });
        expect(validateAccountInput({ provider: 'metrogas', customerNumber: '55-1' })).toMatchObject({ service: 'gas', customer_number: '55-1', reminders_enabled: true });
        expect(() => validateAccountInput({ provider: 'otra', customerNumber: '1' })).toThrow('Elige la empresa');
        expect(() => validateAccountInput({ provider: 'enel', service: 'water', customerNumber: '1' })).toThrow('no corresponde');
        expect(() => validateAccountInput({ provider: 'enel', customerNumber: '  ' })).toThrow('n° de cliente');
        expect(() => validateAccountInput({ provider: 'enel', customerNumber: '1', dueDay: 40 })).toThrow('del 1 al 31');
    });

    it('son privadas: ninguna política de la tabla deja leer a la administración', () => {
        const migration = readFileSync('supabase/migrations/20261118180000_utility_bills.sql', 'utf8');
        const section = migration.slice(migration.indexOf('-- ── 3.'));
        expect(section).toContain('USING (user_id = auth.uid())');
        expect(section).not.toMatch(/get_my_role|community_id/);
    });

    it('el servicio filtra siempre por el dueño', () => {
        const source = readFileSync('src/lib/utilities/residentAccounts.ts', 'utf8');
        const queries = source.match(/from\('resident_utility_accounts'\)[\s\S]*?;/g) ?? [];
        expect(queries.length).toBeGreaterThanOrEqual(4);
        for (const query of queries) {
            if (query.includes('.insert(')) expect(query).toContain('user_id: userId');
            else expect(query).toContain(".eq('user_id', userId)");
        }
    });
});
