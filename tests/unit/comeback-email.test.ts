import { describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => [] as unknown[][]);
vi.mock('@/lib/supabase/supabaseAdmin', () => ({ getSupabaseAdmin: vi.fn() }));
vi.mock('resend', () => ({
    Resend: class {
        emails = { send: async (...args: unknown[]) => { sent.push(args); return { data: { id: 'x' }, error: null }; } };
    },
}));

import { planComebackEmails } from '@/lib/engagement/comeback';
import { sendComebackEmail } from '@/lib/email';
import type { ComebackCandidate } from '@/lib/types';

// 2026-11-28 15:00 en Chile (UTC-3 en verano).
const signup = '2026-11-28T18:00:00Z';
const base: ComebackCandidate = {
    userId: 'u1', email: 'vecina@example.com', name: 'Ana Pérez', role: 'resident',
    createdAt: signup, lastSignInAt: '2026-11-28T18:05:00Z', emailConfirmed: true, alreadySent: false,
    utilityAccounts: 0, residentCode: null, communityName: null,
};

describe('correo de regreso', () => {
    it('sale 2 o 3 días después del registro, no antes ni después', () => {
        expect(planComebackEmails([base], '2026-11-29')).toHaveLength(0);
        expect(planComebackEmails([base], '2026-11-30')).toHaveLength(1);
        expect(planComebackEmails([base], '2026-12-01')).toHaveLength(1);
        expect(planComebackEmails([base], '2026-12-02')).toHaveLength(0);
    });

    it('usa el día de Chile: registrarse a las 22:00 no cuenta como el día siguiente', () => {
        const night = { ...base, createdAt: '2026-11-29T01:00:00Z', lastSignInAt: '2026-11-29T01:05:00Z' };
        expect(planComebackEmails([night], '2026-11-30')).toHaveLength(1);
    });

    it('no le escribe a quien ya volvió, ya lo recibió, no confirmó el correo o es conserje', () => {
        expect(planComebackEmails([{ ...base, lastSignInAt: '2026-11-29T12:00:00Z' }], '2026-11-30')).toHaveLength(0);
        expect(planComebackEmails([{ ...base, alreadySent: true }], '2026-11-30')).toHaveLength(0);
        expect(planComebackEmails([{ ...base, emailConfirmed: false }], '2026-11-30')).toHaveLength(0);
        expect(planComebackEmails([{ ...base, email: null }], '2026-11-30')).toHaveLength(0);
        expect(planComebackEmails([{ ...base, role: 'concierge' }], '2026-11-30')).toHaveLength(0);
        // Sin ingreso registrado cuenta como que no volvió.
        expect(planComebackEmails([{ ...base, lastSignInAt: null }], '2026-11-30')).toHaveLength(1);
    });

    it('elige una sola cosa útil según lo que la persona ya hizo', () => {
        expect(planComebackEmails([base], '2026-11-30')[0].variant).toBe('accounts');
        expect(planComebackEmails([{ ...base, utilityAccounts: 2 }], '2026-11-30')[0].variant).toBe('supermarket');
        const admin = { ...base, role: 'admin', residentCode: 'ABC123', communityName: 'Edificio Sol' };
        const [plan] = planComebackEmails([admin], '2026-11-30');
        expect(plan.variant).toBe('invite');
        expect(plan.residentCode).toBe('ABC123');
        // Admin sin código (edificio en modo vecino): recibe lo mismo que un residente.
        expect(planComebackEmails([{ ...admin, residentCode: null }], '2026-11-30')[0].variant).toBe('accounts');
    });

    it('el correo escapa el nombre y muestra el código de residentes', async () => {
        process.env.RESEND_API_KEY = 're_test';
        await sendComebackEmail({
            userId: 'u1', email: 'vecina@example.com', name: '<b>Ana</b> Pérez', variant: 'invite', residentCode: 'ABC123', communityName: 'Sol',
        });
        const [message] = sent.at(-1) as [{ to: string; subject: string; html: string }];
        expect(message.to).toBe('vecina@example.com');
        expect(message.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
        expect(message.html).not.toContain('<b>Ana');
        expect(message.html).toContain('ABC123');
        expect(message.html).toContain('/admin/users');
        delete process.env.RESEND_API_KEY;
    });
});
