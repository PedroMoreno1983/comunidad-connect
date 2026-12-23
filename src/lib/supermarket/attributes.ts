import { foldAccents } from './text';

// El buscador léxico descarta conectores y números. En estas familias son
// atributos del producto y deben comprobarse antes de ordenar por precio.
const special: Array<[RegExp, RegExp]> = [
  [/\b(?:leche|quesillo|crema|yogur\w*)\b/, /\b(?:sin lactosa|deslactosad[oa])\b/],
  [/\b(?:margarina|quesillo|crema|leche|galletas?)\b/, /\blight\b/],
  [/\bquesos?\b/, /\bsucedane[oa]s?\b/],
  [/\b(?:margarina|mantequilla)\b/, /\b(?:mix|mezcla)\b/],
  [/\b(?:merluza|pescado|filetes?)\b/, /\b(?:tempura|apanad[oa]s?|rebozad[oa]s?|romana)\b/],
  [/\b(?:chocolate|galletas?)\b/, /\brellen[oa]s?\b/],
  [/\b(?:papas?|mani)\b/, /\b(?:jalapeno|merken|cebolla|duquesas?)\b/],
  [/\b(?:pan|leche)\b/, /\b(?:proteina|protein|hi low)\b/],
  [/\b(?:servilletas?|toallas? humedas?)\b/, /\b(?:saten|tela|poliester)\b/],
  [/\b(?:vienesas?|salchichas?|mayonesa)\b/, /\b(?:vegetal|vegan[oa]?|not ?mayo)\b/],
  [/\b(?:trutros?|pollo)\b/, /\bpavo\b/],
  [/\bchampi[nñ]ones?\b/, /\bostra\b/],
  [/\b(?:lechuga|brocoli|coliflor)\b/, /\bfloretes?\b/],
  [/\b(?:shampoo|champu|acondicionador|pasta dental)\b/, /\b(?:baby\w*|infantil|ninos?|kids)\b/],
];

function fat(value: string): number | undefined {
  const found = /\b(\d{1,2})(?:\s*%|\s+(?:de )?(?:grasa|mg)\b)/.exec(value);
  return found ? Number(found[1]) : undefined;
}

export function compatibleAttributes(request: string, product: string): boolean {
  const term = foldAccents(request);
  const name = foldAccents(product);
  if (/\b(?:molida|molido|carne|hamburguesas?)\b/.test(term)) {
    const requested = fat(term);
    if (requested !== undefined && requested !== fat(name)) return false;
    if (/\bvacuno\b/.test(term) && /\b(?:cerdo|pollo|pavo)\b/.test(name)
      && !/\b(?:cerdo|pollo|pavo)\b/.test(term)) return false;
  }
  if (/\bagua\b/.test(term) && /\b(?:con|sin) gas\b/.test(term)) {
    const gas = (value: string) => /\b(con|sin) gas\b/.exec(value)?.[1];
    if (gas(term) !== gas(name)) return false;
  }
  if (/\b(?:sal|azucar|gluten)\b/.test(term)) {
    for (const attribute of ['sal', 'azucar', 'gluten']) {
      if (term.includes('con ' + attribute) && name.includes('sin ' + attribute)) return false;
    }
  }
  if (/\b(?:lechuga|brocoli|coliflor|pimenton|pepino)\b/.test(term)
    && !/\b\d+\s*(?:un|unidades|kg|g)\b/.test(term)
    && /\b(?:[2-9]|\d{2,})\s*(?:un|unidades|uds?)\b/.test(name)) return false;
  if (/\bbolsas? (?:de )?basura\b/.test(term) && !/\bbolsas?\b/.test(name)) return false;
  if (/\borganic[oa]s?\b/.test(name) && !/\borganic[oa]s?\b/.test(term)) return false;
  return !special.some(([family, marker]) => family.test(term) && marker.test(name) && !marker.test(term));
}
