import { describe, expect, it } from 'vitest';
import { bookingClock, hasStarted, overlaps, slotEnd, slotStatus } from '@/lib/amenitySlots';

const now = { day: '2026-12-16', time: '19:12' };
const booking = {
    amenityId: 'quincho', date: '2026-12-17', status: 'confirmed',
    startTime: '20:00:00', endTime: '22:00:00',
} as const;

describe('Agenda de espacios comunes', () => {
    it.each([
        ['18:00', 'Libre'], ['19:00', 'Reservado'], ['20:00', 'Reservado'],
        ['21:00', 'Reservado'], ['22:00', 'Libre'],
    ])('turno de dos horas a las %s', (start, expected) => {
        expect(slotStatus([booking], 'quincho', booking.date, start, now)).toBe(expected);
    });

    it('respeta minutos y segundos en los límites', () => {
        expect(slotEnd('08:30')).toBe('10:30');
        expect(overlaps('08:30', '10:30', '10:30:00', '12:30:00')).toBe(false);
        expect(overlaps('08:30', '10:30', '10:29:59', '12:30:00')).toBe(true);
        expect(overlaps('08:00', '10:00', '08:30', '09:00')).toBe(true);
    });

    it('ignora cancelaciones, otras fechas y otros espacios', () => {
        expect(slotStatus([{ ...booking, status: 'cancelled' }], 'quincho', booking.date, '20:00', now)).toBe('Libre');
        expect(slotStatus([booking], 'piscina', booking.date, '20:00', now)).toBe('Libre');
        expect(slotStatus([booking], 'quincho', now.day, '20:00', now)).toBe('Libre');
    });

    it('solo permite turnos posteriores al momento de reserva', () => {
        expect(hasStarted('2026-12-15', '21:00', now)).toBe(true);
        expect(slotStatus([], 'quincho', now.day, '08:00', now)).toBe('Pasado');
        expect(hasStarted(now.day, '19:12', now)).toBe(true);
        expect(hasStarted(now.day, '19:13', now)).toBe(false);
        expect(hasStarted(booking.date, '08:00', now)).toBe(false);
    });

    it('usa la fecha de Santiago incluso al cambiar el día UTC', () => {
        expect(bookingClock(new Date('2026-12-17T02:59:00Z'))).toEqual({ day: '2026-12-16', time: '23:59' });
        expect(bookingClock(new Date('2026-12-17T03:00:00Z'))).toEqual({ day: '2026-12-17', time: '00:00' });
        expect(bookingClock(new Date('2026-07-17T03:30:00Z'))).toEqual({ day: '2026-07-16', time: '23:30' });
    });
});
