import { foldAccents } from './text';

export function paperFormat(name: string) {
  const label = foldAccents(name);
  if (!/\b(?:papel higienico|toallas? (?:de )?papel|papel (?:de )?cocina)\b/.test(label)) return null;
  const count = /\b(\d+)\s*(?:rollos?|unidades?|un|uds?)\b/.exec(label)
    ?? /\bx\s*(\d+)\b/.exec(label);
  const length = /\b(\d+(?:[.,]\d+)?)\s*(?:metros?|mts?|m)\b/.exec(label);
  const layers = /\b(?:doble(?: hoja)?|hoja doble|2 capas?)\b/.test(label) ? 2
    : /\b(?:triple(?: hoja)?|hoja triple|3 capas?)\b/.test(label) ? 3
    : /\b(?:simple|una hoja|1 capa)\b/.test(label) ? 1 : undefined;
  return {
    rolls: count ? Number(count[1]) : undefined,
    metres: length && !/\btotal(?:es)?\b/.test(label) ? Number(length[1].replace(',', '.')) : undefined,
    layers,
  };
}

export function paperQuote(item: { name: string; quantity: number; lineTotal: number }) {
  const format = paperFormat(item.name);
  if (!format) return null;
  const { rolls, metres, layers } = format;
  const label = layers ? ['', 'hoja simple', 'doble hoja', 'triple hoja'][layers] : 'capas sin confirmar, solo referencia';
  if (!rolls || !metres || item.quantity < 1) {
    return { layers, rate: undefined, note: 'metraje sin confirmar · ' + label };
  }
  const count = rolls * item.quantity;
  const total = count * metres;
  const rate = item.lineTotal / total;
  const number = (value: number) => value.toLocaleString('es-CL', { maximumFractionDigits: 2 });
  return { layers, rate, note: count + ' rollos × ' + number(metres) + ' m = ' + number(total)
    + ' m · $' + number(rate) + '/m · ' + label };
}
