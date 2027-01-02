import type { CoCoApiResponse, CoCoLiveReply, CoCoStreamEvent } from '@/lib/types';

/**
 * La respuesta de CoCo mientras se escribe.
 *
 * El servidor manda una línea JSON por evento (NDJSON). El texto parcial es solo
 * para mostrar: al terminar llega el evento `done` con la respuesta definitiva,
 * la misma que recibe quien no pide transmisión, y reemplaza a la parcial.
 */

export const STREAM_CONTENT_TYPE = 'application/x-ndjson';

/** Quita del texto del modelo lo que nunca se muestra: órdenes de la interfaz e identificadores internos. */
export function cleanReplyText(text: string) {
    return text
        .replace(/NAVEGAR:\/[a-zA-Z0-9/_-]+/g, '')
        .replace(/CMD:[A-Z_]+/g, '')
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, 'identificador interno protegido');
}

/**
 * Limpia el texto a medida que llega. La última palabra se retiene hasta que
 * termina: a medias, un identificador o un "NAVEGAR:/…" todavía no se reconoce.
 */
export function createReplyCleaner() {
    let raw = '';
    let shown = '';
    return (delta: string) => {
        raw += delta;
        const complete = raw.slice(0, raw.search(/\S*$/));
        const clean = cleanReplyText(complete).trimStart();
        const fresh = clean.slice(shown.length);
        shown = clean;
        return fresh;
    };
}

/** Qué está haciendo CoCo mientras no escribe. */
export function toolProgressLabel(names: string[]) {
    const has = (pattern: RegExp) => names.some(name => pattern.test(name));
    if (has(/community_document/)) return 'Leyendo los documentos de la comunidad';
    if (has(/chilean_law|legal_source|legal_act/)) return 'Consultando la normativa';
    if (has(/shopping|supermarket|basket/)) return 'Comparando precios';
    if (has(/public_web|official_page/)) return 'Buscando en la web';
    if (has(/payment|expense|debt|defaulter|charge|financ/)) return 'Revisando los gastos comunes';
    if (has(/amenit|reservation|booking|agenda|parking/)) return 'Revisando disponibilidad';
    if (has(/platform_guide/)) return 'Buscando la pantalla';
    return 'Revisando la información';
}

export function applyStreamEvent(live: CoCoLiveReply, event: CoCoStreamEvent): CoCoLiveReply {
    if (event.type === 'text') return { text: live.text + event.delta, status: '' };
    if (event.type === 'status') return { text: event.keep ?? '', status: event.label };
    return live;
}

/** Lee la respuesta de /api/coco, transmitida o no. Lanza un error si el servidor respondió con uno. */
export async function readCoCoReply(response: Response, onLive?: (live: CoCoLiveReply) => void): Promise<CoCoApiResponse> {
    const finish = (status: number, body: CoCoApiResponse) => {
        if (status >= 400) throw new Error(body.reply || `HTTP ${status}`);
        return body;
    };
    if (!response.headers.get('content-type')?.includes(STREAM_CONTENT_TYPE) || !response.body) {
        return finish(response.status, await response.json().catch(() => ({})) as CoCoApiResponse);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let live: CoCoLiveReply = { text: '', status: '' };
    for (;;) {
        const { done, value } = await reader.read();
        buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        if (done && buffer) lines.push(buffer);
        let changed = false;
        for (const line of lines) {
            if (!line.trim()) continue;
            const event = JSON.parse(line) as CoCoStreamEvent;
            if (event.type === 'done') return finish(event.status, event.body);
            live = applyStreamEvent(live, event);
            changed = true;
        }
        if (changed) onLive?.(live);
        // El mensaje puede haberse procesado: no se reenvía solo.
        if (done) throw new Error('Se cortó la conexión antes de terminar. Abre la conversación de nuevo para ver si CoCo alcanzó a responder.');
    }
}
