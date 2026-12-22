/**
 * 21-12-2026: el enlace de la portada decía "Hola CoCo, administro un edificio" y
 * contestaba Norma. El enrutador del número compartido (whatsapp-norma.ts, repo
 * Compliance) solo pasa a CoCo el saludo exacto; esta es su misma regla.
 */
import { expect, it } from 'vitest';

import { COCO_SALES_WHATSAPP_URL } from '@/lib/config';

it('abre CoCo, no Norma', () => {
    const url = new URL(COCO_SALES_WHATSAPP_URL);
    expect(url.origin + url.pathname).toBe('https://wa.me/56999474056');
    expect(url.searchParams.get('text')).toMatch(/^(hola\s+)?coco[.!?]?$/i);
});
