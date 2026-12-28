import { it, expect } from 'vitest';
import { adminPriorities, residentPriorities } from '@/lib/home/priorities';
import type { AdminDashboardSummary } from '@/lib/types';
import type { ResidentNextUp } from '@/lib/home/types';
const admin: AdminDashboardSummary = {
  unitsTotal: 50,
  residentsActive: 34,
  collectionRate: 80,
  collectionTarget: 100,
  collectionCollected: 80,
  criticalRequests: 2,
  openRequests: 3,
  billingPeriod: '2026-11',
  quorumPct: 86,
  assetsOptimalPct: 95,
  cocoCasesOpen: 1,
  monthlyCollection: [],
  expenseCategories: [],
  amenityUsage: [],
  activeRequests: [],
};
const resident: ResidentNextUp = {
  charge: {
    state: 'open',
    label: 'Cuenta',
    amount: 40,
    includedCount: 1,
    otherOpenCount: 0,
    dueDate: '2026-12-10',
    month: '2026-11',
  },
  installment: {
    agreementId: '1',
    agreementTitle: 'Acuerdo',
    sequence: 1,
    installmentCount: 4,
    dueDate: '2027-01-05',
    amount: 80,
  },
  booking: {
    id: '2',
    amenityName: 'Patio',
    date: '2026-12-30',
    startTime: '12:30',
    endTime: '14:30',
    status: 'confirmed',
  },
  event: {
    id: '3',
    title: 'Asamblea',
    scheduledAt: '2026-12-28T16:00:00Z',
    location: 'Patio',
    modality: 'in_person',
    inProgress: true,
  },
  hasAgreement: true,
};
it('prioritizes emergencies and shows collection gap without calling it overdue', () => {
  const results = adminPriorities(admin);
  expect(results).toHaveLength(3);
  expect(results[0].action).toBe('Revisar urgencias');
  expect(results[1].title).toContain('$20 por recaudar');
});
it('does not invent priorities for an idle building', () => {
  expect(
    adminPriorities({
      ...admin,
      collectionCollected: 110,
      criticalRequests: 0,
      openRequests: 0,
    }),
  ).toEqual([]);
});
it('does not infer collections without a period', () => {
  expect(adminPriorities({ ...admin, billingPeriod: undefined })).toHaveLength(
    2,
  );
});
it('selects at most three actions, putting the live assembly first', () => {
  const rows = residentPriorities(resident, '2026-12-28');
  expect(rows.map((x) => x.action)).toEqual([
    'Ver asamblea',
    'Revisar cuenta',
    'Ver reserva',
  ]);
  expect(rows.some((x) => x.href.startsWith('/admin'))).toBe(false);
});
it('does not present a zero balance as due', () => {
  expect(
    residentPriorities(
      {
        ...resident,
        charge: { ...resident.charge, amount: 0 },
        installment: null,
        event: null,
        booking: null,
      },
      '2026-12-28',
    ),
  ).toEqual([]);
});
