/**
 * Páginas externas (portales de pago de luz, agua, gas…) desde la app nativa.
 *
 * Esos portales no se pueden incrustar en un iframe (la mayoría lo bloquea con
 * X-Frame-Options, y dentro de un iframe se pierden las cookies de sesión y el
 * pago con tarjeta falla). En la app se abren con el navegador integrado del
 * sistema (@capacitor/browser: SFSafariViewController en iOS, Custom Tabs en
 * Android): se ve dentro de Convive, muestra el dominio real y conserva la
 * sesión. Al cerrarlo, la app sabe que la persona volvió.
 *
 * En la web no hace nada y el enlace sigue su curso normal (pestaña nueva).
 */
import { isNativeApp } from './biometricBridge';

/** Solo https: nunca se abre en el navegador integrado una dirección arbitraria. */
export function isOpenableExternalUrl(url: string): boolean {
    try {
        return new URL(url).protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * Abre la página en el navegador integrado si es la app nativa. Devuelve true
 * si la abrió (quien llama debe evitar la navegación del enlace) y avisa con
 * onClose cuando la persona la cierra.
 */
export async function openInAppBrowser(url: string, onClose?: () => void): Promise<boolean> {
    if (!isNativeApp() || !isOpenableExternalUrl(url)) return false;
    const { Browser } = await import('@capacitor/browser');
    if (onClose) {
        const listener = await Browser.addListener('browserFinished', () => {
            void listener.remove();
            onClose();
        });
    }
    // Barra del color de papel de Convive (--cc-paper).
    await Browser.open({ url, presentationStyle: 'popover', toolbarColor: '#FAF7F1' });
    return true;
}

/**
 * Para el onClick de un enlace externo: en la app nativa evita la navegación
 * y abre el navegador integrado; en la web deja que el enlace abra su pestaña.
 */
export function handleExternalLinkClick(event: { preventDefault: () => void }, url: string, onClose?: () => void): boolean {
    if (!isNativeApp() || !isOpenableExternalUrl(url)) return false;
    event.preventDefault();
    void openInAppBrowser(url, onClose);
    return true;
}
