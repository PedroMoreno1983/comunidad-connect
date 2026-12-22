import { foldAccents } from '@/lib/supermarket/text';

const normalize = (message: string) => foldAccents(message).replace(/\s+/g, ' ');

export function requestsReadOnly(message: string) {
    return /\b(solo (?:de )?lectura|sin (?:hacer |realizar )?cambios|no (?:ejecutes|hagas|realices) cambios)\b/.test(normalize(message));
}

// "Agenda el quincho" es una orden. "La agenda", "mi reserva" y las
// consultas de disponibilidad no autorizan a proponer una reserva nueva.
export function reservationIntent(message: string) {
    const text = normalize(message);
    if (!/\b(agenda|agendar|agendame|reservas?|reservar|reservame)\b/.test(text)) return;
    const negated = /\b(no (?:quiero |necesito |vayas a )?|sin )(?:hacer una )?(?:reserv\w*|agend\w*)\b/.test(text);
    const command = /(?:^|[.!,:;¿?]\s*|\b(?:por favor|quiero|necesito|puedes|podrias|me puedes|y|coco) )(?:reservame|agendame|reservar|agendar|(?:agenda|reserva) (?:el|la|un|una|para|quincho|piscina|cancha|sala|salon|gimnasio)\b)/.test(text);
    if (command && !negated && !requestsReadOnly(text)) return 'create';
    const cancel = /\b(cancel\w*|anul\w*|elimina\w*)\b/.test(text);
    if (!cancel && /\b(agenda (?:comunitaria|del?|para|hoy|manana|semanal)|(?:la|mi|nuestra|esa|esta|su) agenda|^agenda)\b/.test(text)) return 'agenda';
    if (negated || /\b(?:mi|la|una|esa|esta) reserva\b|\b(reservas|agenda)\b/.test(text) || /\b(puedo|posible|disponibilidad|como)\b/.test(text)) return 'query';
}

function shoppingScope(text: string) {
    if (/\b(grupal(?:es)?|comunitari[oa]s?|colectiv[oa]s?|en grupo|(?:con|de) (?:los |mis )?vecinos|del condominio)\b/.test(text)
        && !/\b(?:sin|no es una|no quiero una) (?:compra |pedido )?grupal\b/.test(text)) return 'group';
    if (/\b(supermercados?|lista de (?:compras?|supermercado)|mi lista(?! de )|carrito|por tienda|jumbo|lider|unimarc|santa isabel|acuenta|compare_shopping_list)\b/.test(text)) return 'personal';
}

export function personalPriceQuery(message: string, previousUserMessage = '') {
    const text = normalize(message);
    if (!/\b(compara(?:r|me|mos|cion|los|las)?|cotiza(?:r|me)?|precios?|mas barat[oa]s?|donde (?:me )?sale|compare_shopping_list)\b/.test(text)) return false;
    const scope = shoppingScope(text);
    if (scope) return scope === 'personal';
    return /\b(productos|catalogo|esos|esa lista|los mismos|comparalos)\b/.test(text)
        && shoppingScope(normalize(previousUserMessage)) === 'personal';
}
