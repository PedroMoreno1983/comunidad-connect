import type { AdminDashboardSummary } from '@/lib/types';
import type { ResidentNextUp, HomePriority } from './types';
import { chileDateOfInstant } from './nextUp';

export function adminPriorities(data: AdminDashboardSummary): HomePriority[] {
  const list: HomePriority[] = [];
  if (data.criticalRequests > 0)
    list.push({
      title:
        data.criticalRequests === 1
          ? '1 emergencia abierta'
          : data.criticalRequests + ' emergencias abiertas',
      action: 'Revisar urgencias',
      href: '/admin/mantenimiento',
    });
  const remaining = data.collectionTarget - data.collectionCollected;
  if (remaining > 0 && data.billingPeriod)
    list.push({
      title:
        '$' +
        remaining.toLocaleString('es-CL') +
        ' por recaudar · ' +
        data.billingPeriod,
      action: 'Ver cobranza',
      href: '/admin/finanzas/cobranza',
    });
  if (data.openRequests > 0)
    list.push({
      title:
        data.openRequests === 1
          ? '1 solicitud abierta'
          : data.openRequests + ' solicitudes abiertas',
      action: 'Ver solicitudes',
      href: '/admin/mantenimiento',
    });
  if (!data.unitsTotal && !data.residentsActive)
    list.push({
      title: 'Configura tu comunidad',
      action: 'Revisar unidades',
      href: '/admin/units',
    });
  return list.slice(0, 3);
}

export function residentPriorities(
  next: ResidentNextUp | null,
  today: string,
): HomePriority[] {
  if (!next) return [];
  const list: HomePriority[] = [];
  const { event, charge, installment, booking } = next;
  if (event)
    list.push({
      title: event.inProgress ? 'Asamblea en curso' : event.title,
      action: 'Ver asamblea',
      href: '/votaciones/asambleas',
      day: event.inProgress ? '' : chileDateOfInstant(event.scheduledAt),
    });
  if (charge.state !== 'clear' && charge.amount > 0)
    list.push({
      title: charge.label + ' · $' + charge.amount.toLocaleString('es-CL'),
      action: 'Revisar cuenta',
      href: '/expenses',
      day: charge.dueDate || today,
    });
  if (installment)
    list.push({
      title: 'Cuota ' + installment.sequence + ' del convenio',
      action: 'Ver cuota',
      href: '/expenses',
      day: installment.dueDate,
    });
  if (booking)
    list.push({
      title: booking.amenityName + ' · ' + booking.startTime.slice(0, 5),
      action: 'Ver reserva',
      href: '/amenities',
      day: booking.date,
    });
  return list
    .sort((a, b) => (a.day || '').localeCompare(b.day || ''))
    .slice(0, 3);
}
