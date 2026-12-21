/** El enlace de la landing tiene que llegar a CoCo (no a Norma) y dejar al interesado en el CRM. */
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { saysTheyManage } from '@/lib/coco/whatsappGuest';
import { COCO_SALES_WHATSAPP_URL } from '@/lib/config';

it('abre CoCo con un mensaje que lo identifica como interesado', () => {
    const url = new URL(COCO_SALES_WHATSAPP_URL);
    const message = url.searchParams.get('text') || '';
    expect(url.origin + url.pathname).toBe('https://wa.me/56999474056');
    expect(message).toMatch(/^hola coco\b/i);
    expect(saysTheyManage(message)).toBe(true);
});
