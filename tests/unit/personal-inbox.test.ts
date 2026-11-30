import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { htmlToText, isInlineBillAsset, personalAttachmentKind, pickMatchingAccount } from '@/lib/utilities/personalInboxRules';
import { matchPersonalProvider } from '@/lib/utilities/providers';

vi.mock('@/lib/finance/billsInbox', () => ({
    handleInboundEmail: vi.fn(),
    verifySvixSignature: vi.fn(() => true),
}));
vi.mock('@/lib/utilities/personalInbox', () => ({
    handlePersonalInbound: vi.fn(),
}));

import { handleInboundEmail, verifySvixSignature } from '@/lib/finance/billsInbox';
import { handlePersonalInbound } from '@/lib/utilities/personalInbox';
import { POST } from '@/app/api/inbound/bills/route';

describe('reenvío personal de boletas', () => {
    it('el cuerpo del correo se lee sin el script, y el n° asocia una sola cuenta', () => {
        const text = htmlToText('<style>body{}</style><p>Total a pagar $9.000</p><script>Total a pagar $1</script>');
        expect(text).toContain('9.000');
        expect(text).not.toContain('$1');
        expect(personalAttachmentKind({ content_type: 'application/octet-stream', filename: 'boleta.HEIC' })).toBe('image/heic');
        expect(personalAttachmentKind({ content_type: 'text/calendar', filename: 'cita.ics' })).toBeNull();
        expect(isInlineBillAsset({ filename: 'logo.png', content_type: 'image/png', size: 4000 })).toBe(true);
        expect(isInlineBillAsset({ filename: 'boleta.jpg', content_type: 'image/jpeg', content_disposition: 'inline', size: 800_000 })).toBe(true);
        expect(isInlineBillAsset({ filename: 'boleta.pdf', content_type: 'application/pdf', content_disposition: 'inline', size: 80_000 })).toBe(false);
        expect(isInlineBillAsset({ filename: 'boleta.jpg', content_type: 'image/jpeg', size: 400_000 })).toBe(false);
        const accounts = [
            { id: 'a', customerNumber: '12345-6' },
            { id: 'b', customerNumber: '999' },
        ];
        expect(pickMatchingAccount(accounts, '12.345-6')).toEqual({ accountId: 'a', ambiguous: false });
        expect(pickMatchingAccount([{ id: 'a', customerNumber: '1' }, { id: 'b', customerNumber: '1' }], '1').ambiguous).toBe(true);
        expect(matchPersonalProvider('VTR Móvil')).toMatchObject({ id: 'vtr-movil' });
        expect(matchPersonalProvider('Movistar')).toBeUndefined();
    });

    it('un correo que no es de la comunidad se ofrece a la dirección personal', async () => {
        process.env.RESEND_INBOUND_WEBHOOK_SECRET = 'whsec_test';
        vi.mocked(handleInboundEmail).mockResolvedValue({ ignored: 'unknown_recipient' });
        vi.mocked(handlePersonalInbound).mockResolvedValue({ userId: 'persona', stored: 1, attachments: 1 });
        const response = await POST(new NextRequest('http://localhost/api/inbound/bills', {
            method: 'POST', body: '{"type":"email.received"}',
        }));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ userId: 'persona', stored: 1, attachments: 1 });
        expect(handlePersonalInbound).toHaveBeenCalledOnce();

        vi.mocked(handlePersonalInbound).mockClear();
        vi.mocked(handleInboundEmail).mockResolvedValue({ communityId: 'comunidad', stored: 1, registered: 0, attachments: 1 });
        await POST(new NextRequest('http://localhost/api/inbound/bills', { method: 'POST', body: '{}' }));
        expect(handlePersonalInbound).not.toHaveBeenCalled();
        expect(verifySvixSignature).toHaveBeenCalled();
        delete process.env.RESEND_INBOUND_WEBHOOK_SECRET;
    });
});
