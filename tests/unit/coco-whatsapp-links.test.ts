/** 22-12-2026: CoCo mandó "/admin/finanzas" por WhatsApp y llegó con el dominio de Norma. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { WHATSAPP_CHANNEL_PROMPT, withConviveLinks, withNavigationLink } from '@/lib/coco/whatsappLinks';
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

describe('por WhatsApp CoCo deriva con enlaces, no con pantallas', () => {
    it('agrega el enlace cuando el modelo pidió navegar', () => {
        const reply = withNavigationLink('Ahí puedes ver los morosos.', '/admin/finanzas', 'admin');
        expect(withConviveLinks(reply)).toBe(`Ahí puedes ver los morosos.\n\n[Finanzas](${CANONICAL_SITE_URL}/admin/finanzas)`);
    });

    it('no lo repite, ni manda a páginas que su rol no ve o que no existen', () => {
        const linked = 'Está en [Finanzas](/admin/finanzas).';
        expect(withNavigationLink(linked, '/admin/finanzas', 'admin')).toBe(linked);
        expect(withNavigationLink('Hola', '/admin/finanzas', 'resident')).toBe('Hola');
        expect(withNavigationLink('Hola', '/no-existe', 'admin')).toBe('Hola');
        expect(withNavigationLink('Hola', undefined, 'admin')).toBe('Hola');
    });

    it('el agente recibe la regla del canal solo por WhatsApp', () => {
        expect(WHATSAPP_CHANNEL_PROMPT).toMatch(/No hay pantalla/);
        expect(readFileSync('src/lib/coco/agent.ts', 'utf8')).toContain("userCtx.channel === 'whatsapp' ? WHATSAPP_CHANNEL_PROMPT : ''");
    });
});
