import type { Booking } from './types';
import { todayInChile } from './finance/chileDates';

const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function bookingClock(now = new Date()) {
    return { day: todayInChile(now), time: clock.format(now) };
}

export function slotEnd(start: string) {
    return String(Number(start.slice(0, 2)) + 2).padStart(2, '0') + start.slice(2);
}

// PostgreSQL devuelve HH:mm:ss y el selector usa HH:mm. Los extremos contiguos no se pisan.
export function overlaps(start: string, end: string, otherStart: string, otherEnd: string) {
    return start.padEnd(8, ':00') < otherEnd.padEnd(8, ':00')
        && otherStart.padEnd(8, ':00') < end.padEnd(8, ':00');
}

export function hasStarted(day: string, start: string, now = bookingClock()) {
    return day < now.day || (day === now.day && start.slice(0, 5) <= now.time);
}

type Reservation = Pick<Booking, 'amenityId' | 'date' | 'startTime' | 'endTime' | 'status'>;

export function slotStatus(bookings: Reservation[], amenityId: string, day: string, start: string, now: ReturnType<typeof bookingClock>) {
    if (hasStarted(day, start, now)) return 'Pasado';
    const end = slotEnd(start);
    return bookings.some(b => b.amenityId === amenityId && b.date === day && b.status === 'confirmed'
        && overlaps(start, end, b.startTime, b.endTime)) ? 'Reservado' : 'Libre';
}
