/**
 * Compra mínima de cada supermercado, para avisar antes de abrir el carro.
 * Solo se informa un monto cuando está en una fuente oficial con fecha; si no,
 * se pide revisarlo en la tienda (cambia por comuna y por promociones).
 */

export interface StoreMinimum {
    /** Mínimo para retiro en tienda o auto, si la tienda lo publica. */
    pickupClp?: number;
    /** Rango del mínimo para despacho a domicilio (varía por comuna). */
    deliveryClp?: [number, number];
    source: string;
    /** Fecha de los términos consultados. */
    asOf: string;
}

export const STORE_MINIMUMS: Readonly<Record<string, StoreMinimum>> = {
    // Términos y condiciones de jumbo.cl, puntos 14.2.1.4 y 14.3.2 (última actualización: 03-08-2026).
    Jumbo: {
        pickupClp: 19_990,
        deliveryClp: [19_990, 50_000],
        source: 'https://www.jumbo.cl/informaciones-legales/terminos-y-condiciones',
        asOf: '2026-08-03',
    },
};

const money = (value: number) => `$${Math.round(value).toLocaleString('es-CL')}`;

export interface MinimumNotice {
    text: string;
    /** Cuánto falta para el mínimo de retiro; 0 si ya se cumple o no se conoce. */
    missingClp: number;
    source?: string;
}

/** Aviso de compra mínima para el carro de una tienda. */
export function minimumNotice(store: string, totalClp: number): MinimumNotice {
    const rule = STORE_MINIMUMS[store];
    if (!rule) {
        return { text: `Revisa en ${store} la compra mínima y el costo de despacho para tu comuna antes de pagar.`, missingClp: 0 };
    }
    const delivery = rule.deliveryClp
        ? ` Para despacho, el mínimo va de ${money(rule.deliveryClp[0])} a ${money(rule.deliveryClp[1])} según tu comuna.`
        : '';
    if (rule.pickupClp && totalClp < rule.pickupClp) {
        const missing = rule.pickupClp - totalClp;
        return {
            text: `Te faltan ${money(missing)} para la compra mínima de ${store} (${money(rule.pickupClp)} para retiro).${delivery}`,
            missingClp: missing,
            source: rule.source,
        };
    }
    return {
        text: `Cumples la compra mínima de ${store} para retiro${rule.pickupClp ? ` (${money(rule.pickupClp)})` : ''}.${delivery}`,
        missingClp: 0,
        source: rule.source,
    };
}
