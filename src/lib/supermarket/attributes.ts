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
  [/\b(?:lechuga|brocoli|coliflor)\b/, /\bfloretes?\b/],
  [/\bpasta dental\b/, /\b(?:baby\w*|bebes?|infantil\w*|ninos?|kids)\b/],
  [/\bharina\b/, /\b(?:para pan|panader[oa]|panificable|pan rustico)\b/],
  [/\bquin[ou]a\b/, /\bmediterrane[oa]\b/],
  [/\byogh?ur\w*\b/, /\b1\s*(?:\+|mas|\s)\s*1\b/],
  [/\bquesillos?\b/, /\b(?:sin sal|sin sodio|bajo en sodio)\b/],
  [/\bpapas?\b/, /\b(?:baby|coctel)\b/],
  [/\bbrocolis?\b/, /\b(?:purpura|morado)\b/],
  [/\bcoliflor(?:es)?\b/, /\bromanesco\b/],
  [/\bchampinon(?:es)?\b/, /\b(?:port[ao]bell[oa]s?|ostra)\b/],
  [/\b(?:pulpa|cerdo)\b/, /\b(?:crioll[ao]|adobad[oa]|marinad[oa])\b/],
  [/\bjugos?\b/, /\b(?:mix|mezcla|multifruta)\b/],
  [/\bjugos?\b/, /\bvitaminas?\b/],
  [/\bjugos?\b/, /\b(?:sin azucar|zero|light)\b/],
  [/\bgalletas?\b/, /\b(?:baj[oa]s? en sodio|sin sal|reducid[oa]s? en sodio)\b/],
  [/\bcereal(?:es)?\b/, /\bazucarad[oa]s?\b/],
  [/\b(?:lavalozas?|cloro)\b/, /\bcon?centrad[oa]s?\b/],
  [/\bcloro\b/, /\b(?:destructor de hongos|no toxico|gel)\b/],
  [/\blimpiador(?:es)?\b/, /\b(?:piso|pisos|pavimento)\b/],
  [/\bpasta(?:s)? dental(?:es)?\b/, /\b(?:blanqueador\w*|blanqueamiento|white\w*)\b/],
  [/\bpasta(?:s)? dental(?:es)?\b/, /\b(?:sensibilidad|sensibles?|sensitive)\b/],
];

// En ocasiones el catálogo sólo entrega la línea infantil en el campo marca.
function childHairCare(label: string) {
  return /\b(?:baby\w*|bebes?|infantil\w*|ninos?|kids|brillitos|sin lagrimas|gotas de brillo|fuerza y vitamina|johnson(?:['’´ ]?s)?)\b/.test(label)
    || (/\bsimond(?:['’´ ]?s)?\b/.test(label) && /\b(?:neutro|manzanilla|camomilla)\b/.test(label));
}

function fat(value: string): number | undefined {
  const found = /\b(\d{1,2})(?:\s*%|\s+(?:de )?(?:grasa|mg)\b)/.exec(value);
  return found ? Number(found[1]) : undefined;
}

export function compatibleAttributes(request: string, product: string, byWeight = false, brand = ''): boolean {
  const term = foldAccents(request);
  const name = foldAccents(product);
  // Una restricción explícita necesita evidencia en la ficha. No basta
  // con que falte la afirmación contraria.
  for (const marker of [
    /\b(?:sin gluten|libre de gluten|sin tacc)\b/,
    /\b(?:sin lactosa|deslactosad[oa]|libre de lactosa)\b/,
    /\b(?:sin sal|sin sodio)\b/,
    /\b(?:sin azucar(?:es)?|libre de azucar(?:es)?)\b(?!\s+(?:anadid|agregad))/,
    /\b(?:sin azucar(?:es)? (?:anadid|agregad)\w*)\b/,
    /\borganic[oa]s?\b/,
  ]) {
    if (marker.test(term) && !marker.test(name)) return false;
  }
  if (/\b(?:perros?|gatos?)\b/.test(term) && /\b(?:alimento|comida|snack|croquetas?)\b/.test(term)) {
    for (const variant of [/\b(?:perros?|canin[oa]s?)\b/, /\b(?:gatos?|felin[oa]s?)\b/,
      /\b(?:cachorros?|puppy)\b/, /\b(?:gatitos?|kitten)\b/, /\badult[oa]s?\b/, /\bsenior\b/]) {
      if (variant.test(term) && !variant.test(name)) return false;
    }
  }
  if (/^(?:pina|sandia|melon|mango|repollo|zapallo italiano|berenjena|acelga|frutilla|choclo|menta)\b/.test(term)
    && !/\b(?:congelad\w*|grano|trozos?|rodajas?|picad\w*|ensalada|jugo|deshidratad\w*)\b/.test(term)
    && /\b(?:agua|refresco|sabor|congelad\w*|minuto verde|frutos del maipo|ensalada|hamburguesa|asadas?|trozos?|trocitos|picad\w*|chocolate|mentas|jarabe|jugo)\b/.test(name)) return false;
  if (/^(?:perejil|albahaca|romero|ciboulette)$/.test(term)
    && /\b(?:sobre|deshidratad[oa]|gourmet|seco|seca|display|polvo|molido)\b/.test(name)) return false;
  if (/^pilas?\b/.test(term) && /\baaa?\b/.test(term)
    && term.match(/\baaa?\b/)?.[0] !== name.match(/\baaa?\b/)?.[0]) return false;
  if (/^panal(?:es)?\b/.test(term)) {
    const size = /\btalla\s+([a-z]{1,4})\b/.exec(term)?.[1];
    if (size && size !== /\btalla\s+([a-z]{1,4})\b/.exec(name)?.[1]) return false;
    if (/\badultos?\b/.test(term) !== /\badultos?\b/.test(name)) return false;
  }
  const metres = (s: string) => /\b(\d+(?:[.,]\d+)?)\s*(?:m|mts?|metros?)\b/.exec(s)?.[1]?.replace(',', '.');
  if (metres(term) && Number(metres(name)) !== Number(metres(term))) return false;
  if (/\b(?:shampoo|champu|acondicionador)\b/.test(term)
    && !childHairCare(term) && childHairCare(name + ' ' + foldAccents(brand))) return false;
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
  // El valor por defecto pack_units=1 no acredita una pieza en la verdulería.
  if (!byWeight && /\b(?:lechuga escarola|pepino ensalada|pimenton rojo|brocoli|coliflor)\b/.test(term)
    && !/\b\d+(?:[.,]\d+)?\s*(?:kg|g|gr|un|unidades|uds?)\b/.test(term)
    && !/\b(?:1\s*(?:un|unidad|ud)|por unidad|c\/u)\b/.test(name)) return false;
  if (/\bbolsas? (?:de )?basura\b/.test(term) && !/\bbolsas?\b/.test(name)) return false;
  if (/\borganic[oa]s?\b/.test(name) && !/\borganic[oa]s?\b/.test(term)) return false;
  return !special.some(([family, marker]) => family.test(term) && marker.test(name) && !marker.test(term));
}
