import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UtilityPaymentHistory } from '@/components/utilities/UtilityPaymentHistory';
import type { ResidentUtilityAccount, UtilityPaymentRecord } from '@/lib/types';
import { buildUtilityPaymentHistory } from '@/lib/utilities/paymentHistory';

function record(period: string, amount: number | null, paidAt = '2026-12-01T02:20:00.000Z'): UtilityPaymentRecord {
    return { period, amount, paidAt, dueDate: null };
}

const home: ResidentUtilityAccount = {
    id: 'account-a', service: 'electricity', provider: 'enel', alias: 'Casa', customerNumber: 'SYNTHETIC1717',
    dueDay: null, remindersEnabled: false, lastPaidPeriod: null,
    paymentHistory: [record('2026-11', 24500), record('2026-10', 19000)],
};

const other: ResidentUtilityAccount = {
    ...home,
    id: 'account-b', service: 'water', provider: 'aguas-andinas', alias: 'Depto',
    paymentHistory: [record('2026-11', null), record('2026-10', 0), record('2026-09', null)],
};

describe('historial privado de cuentas', () => {
    it('ordena por período de boleta, no por cuándo se registraron los pagos', () => {
        const history = buildUtilityPaymentHistory([home, other]);
        expect(history.periods).toEqual(['2026-11', '2026-10', '2026-09']);
        expect(history.months.map(x => [x.period, x.recordedTotal, x.missingAmounts])).toEqual([
            ['2026-11', 24500, 1], ['2026-10', 19000, 0], ['2026-09', null, 1],
        ]);
        expect(history.months[0].records[0].recordedOn).toBe('2026-11-30');
    });

    it('combina filtros sin imputar los montos faltantes, y respeta el cero explícito', () => {
        const filtered = buildUtilityPaymentHistory([home, other], { accountId: other.id, period: '2026-10' });
        expect(filtered.months).toHaveLength(1);
        expect(filtered.months[0]).toMatchObject({ period: '2026-10', recordedTotal: 0, missingAmounts: 0,
            records: [{ accountId: other.id, amount: 0 }] });
        expect(buildUtilityPaymentHistory([home, other], { accountId: home.id, period: '2026-09' }).months).toEqual([]);
    });

    it('no duplica un registro de una misma cuenta y evita períodos o montos inválidos', () => {
        const history = buildUtilityPaymentHistory([{ ...home, paymentHistory: [
            record('2026-11', 200, '2026-11-20T16:00:00Z'),
            record('2026-11', 300, '2026-11-30T16:00:00Z'),
            record('2026-12', -4, 'fecha desconocida'),
            record('2026-17', 890),
        ] }]);
        expect(history.months.map(x => [x.period, x.recordedTotal, x.records.length])).toEqual([
            ['2026-12', null, 1], ['2026-11', 300, 1],
        ]);
        expect(history.months[0].records[0].recordedOn).toBeNull();
    });

    it('renderiza el historial con sus filtros, fuentes y subtotales sin exponer números de cliente', () => {
        const html = renderToStaticMarkup(createElement(UtilityPaymentHistory, { accounts: [home, other] }));
        expect(html).toContain('Historial de pagos');
        expect(html).toContain('No son comprobantes ni confirmaciones del proveedor.');
        expect(html).toContain('Todos los períodos');
        expect(html).toContain('Todas las cuentas');
        expect(html).toContain('noviembre 2026');
        expect(html).toContain('Subtotal registrado: ');
        expect(html).toContain('1 pago sin monto');
        expect(html).toContain('24.500');
        expect(html).toContain('Sin montos registrados');
        expect(html).toContain('Registrado por ti');
        expect(html).toContain('dateTime="2026-11-30"');
        expect(html).not.toContain(home.customerNumber);
    });

    it('no infiere un pago histórico desde una marca sin registro', () => {
        const html = renderToStaticMarkup(createElement(UtilityPaymentHistory, {
            accounts: [{ ...home, lastPaidPeriod: '2026-11', paymentHistory: [] }],
        }));
        expect(html).toContain('Todavía no hay pagos registrados.');
        expect(html).not.toContain('Total registrado:');
    });
});
