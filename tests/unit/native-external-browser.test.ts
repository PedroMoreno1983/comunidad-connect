/**
 * Portales externos en la app nativa (01-12-2026): se abren en el navegador
 * integrado (@capacitor/browser) en vez de un iframe, y la app sabe cuándo
 * la persona vuelve.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ value: false }));
const browser = vi.hoisted(() => {
    let finished: (() => void) | null = null;
    return {
        open: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
        addListener: vi.fn(async (_event: string, callback: () => void) => {
            finished = callback;
            return { remove: browser.remove };
        }),
        finish: () => finished?.(),
    };
});

vi.mock('@/lib/native/biometricBridge', () => ({ isNativeApp: () => native.value }));
vi.mock('@capacitor/browser', () => ({ Browser: { open: browser.open, addListener: browser.addListener } }));

import { handleExternalLinkClick, isOpenableExternalUrl, openInAppBrowser } from '@/lib/native/externalBrowser';

describe('navegador integrado para portales externos', () => {
    beforeEach(() => {
        native.value = false;
        vi.clearAllMocks();
    });

    it('en la web no hace nada: el enlace abre su pestaña', async () => {
        const event = { preventDefault: vi.fn() };
        expect(handleExternalLinkClick(event, 'https://www.enel.cl')).toBe(false);
        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(await openInAppBrowser('https://www.enel.cl')).toBe(false);
        expect(browser.open).not.toHaveBeenCalled();
    });

    it('en la app abre el navegador integrado y avisa al cerrarlo', async () => {
        native.value = true;
        const onClose = vi.fn();
        expect(await openInAppBrowser('https://www.enel.cl/pago', onClose)).toBe(true);
        expect(browser.open).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://www.enel.cl/pago', presentationStyle: 'popover' }));
        expect(browser.addListener).toHaveBeenCalledWith('browserFinished', expect.any(Function));
        browser.finish();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(browser.remove).toHaveBeenCalled();
    });

    it('en la app evita la navegación del enlace', () => {
        native.value = true;
        const event = { preventDefault: vi.fn() };
        expect(handleExternalLinkClick(event, 'https://www.metrogas.cl/pagar-mi-cuenta')).toBe(true);
        expect(event.preventDefault).toHaveBeenCalled();
    });

    it('solo abre direcciones https', async () => {
        native.value = true;
        expect(isOpenableExternalUrl('http://inseguro.cl')).toBe(false);
        expect(isOpenableExternalUrl('javascript:alert(1)')).toBe(false);
        expect(isOpenableExternalUrl('no es url')).toBe(false);
        expect(await openInAppBrowser('http://inseguro.cl')).toBe(false);
        expect(browser.open).not.toHaveBeenCalled();
    });
});
