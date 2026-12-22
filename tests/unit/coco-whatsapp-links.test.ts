/** 22-12-2026: CoCo mandó "/admin/finanzas" por WhatsApp y llegó con el dominio de Norma. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { withConviveLinks } from '@/lib/coco/whatsappLinks';
import { CANONICAL_SITE_URL } from '@/lib/config';

it('completa los enlaces internos con el dominio de Convive', () => {
    expect(withConviveLinks('• [Finanzas](/admin/finanzas) y [Egresos](/admin/finanzas/egresos)'))
        .toBe(`• [Finanzas](${CANONICAL_SITE_URL}/admin/finanzas) y [Egresos](${CANONICAL_SITE_URL}/admin/finanzas/egresos)`);
});

it('no toca los enlaces completos ni el texto', () => {
    const text = 'Mira [la ley](https://www.bcn.cl/leychile) el 24/7 (o/y mañana).';
    expect(withConviveLinks(text)).toBe(text);
});

it('todas las respuestas del webhook pasan por ahí', () => {
    const route = readFileSync('src/app/api/coco/whatsapp/route.ts', 'utf8');
    expect(route).toMatch(/const respond = \([^)]*\) => \{\s*const linked = withConviveLinks\(text\);/);
});
