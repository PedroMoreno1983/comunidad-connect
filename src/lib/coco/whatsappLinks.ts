import { CANONICAL_SITE_URL } from '@/lib/config';
import { COCO_NAV_MAP, getCoCoNavigationForRole } from './navigation';

/**
 * Se suma al final del prompt cuando la persona escribe por WhatsApp: el prompt
 * maestro está pensado para el chat de la app, que sí ve y mueve la pantalla.
 */
export const WHATSAPP_CHANNEL_PROMPT = `**Canal: WhatsApp.** La persona te escribe desde WhatsApp, no desde la app. Esto manda sobre lo anterior:
- No hay pantalla ni "Página actual". No ofrezcas resumir ni explicar lo que está mirando, y no digas "te llevo": no puedes abrirle nada.
- No uses NAVEGAR ni CMD. Para enviarla a una sección, pon en el texto el enlace a la página de Convive en markdown con su ruta, p. ej. [Finanzas](/admin/finanzas). Convive completa el dominio.
- Si ofreces varias opciones que tienen página, cada una lleva su enlace. Usa solo rutas que conoces y que su rol puede ver.
- Si puedes resolverlo aquí con una herramienta, ofrécelo primero; el enlace es para seguir en la app.`;

/**
 * En el chat web, "[Finanzas](/admin/finanzas)" abre Convive. Por WhatsApp hay que mandar el
 * dominio: el número compartido completa los enlaces relativos con el de Norma.
 */
export function withConviveLinks(text: string): string {
    return text.replace(/\]\(\/(?!\/)/g, `](${CANONICAL_SITE_URL}/`);
}

/**
 * Si el modelo igual pidió navegar (NAVEGAR:/ruta), en la app se abre la página; por WhatsApp
 * eso se perdía y quedaba un "te llevo" sin enlace. Aquí se agrega el enlace, si su rol la ve.
 */
export function withNavigationLink(reply: string, navigate: string | undefined, role: string | null | undefined): string {
    const target = getCoCoNavigationForRole(navigate, role);
    if (!target || reply.includes(`](${target})`) || reply.includes(`](${CANONICAL_SITE_URL}${target})`)) return reply;
    return `${reply}\n\n[${COCO_NAV_MAP[target] ?? 'Abrir en Convive'}](${target})`.trim();
}
