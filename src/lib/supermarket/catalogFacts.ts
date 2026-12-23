import { foldAccents } from './text';

// Comprobado en las fichas de Chile el 23-12-2026. La clave de tienda nunca
// basta por sí sola: exigir también el SKU y el título original del formato.
// No se persisten ni se reemplazan precios, disponibilidad o identificadores.
const facts: [string, string, string, string][] = [
  ['Tottus','110622050','Lechuga Escarola','1 un'],
  ['Tottus','110622231','Pepino Ensalada','1 un'],
  ['Tottus','110624746','Pimentón Rojo','1 un'],
  ['Tottus','111865675','Pimentón Rojo Morrón','1 un'],
  ['Tottus','110623226','Brócoli','1 un'],
  ['Tottus','111865555','Coliflor','1 un'],
  ['Lider','00073017065167','Pepino Ensalada','1 un'],
  ['Lider','00780467517004','Pepino Ensalada','1 un'],
  ['Jumbo','2034037','Pechuga Deshuesada de Pollo Sadia 1 kg','congelada'],
  ['Lider','00780493001482','Limpiador Multiespacios Líquido Armonía Botella 900 ml','multiuso'],
  ['Jumbo','2025110','Toalla de Papel Favorita Estilo 24 m 2 un.','doble hoja'],
  ['Santa Isabel','35253','Toalla de Papel Favorita Estilo 24 m 2 un.','doble hoja'],
  ['Lider','00780650040156','Toalla de Papel Nova 14m 2 Un','doble hoja'],
  ['aCuenta','891014','Toalla de Papel Nova 14m 2 Un Nova','doble hoja'],
  ['Tottus','155967373','Toalla de Papel Multiuso 22 mts Favorita 2 un','doble hoja'],
  ['Tottus','153119318','Papel Higiénico Familiar 22 mts Soft 4 un','doble hoja'],
];

const lookup = new Map(facts.map(([store, sku, name, suffix]) => [store + ':' + sku, { name, suffix }]));
const normalize = (s: string) => foldAccents(s).replace(/[.,](?=\s|$)/g, '').replace(/\s+/g, ' ').trim();

export function withCatalogFacts(row: Record<string, unknown>): Record<string, unknown> {
  const fact = lookup.get(row.store + ':' + row.sku);
  if (!fact || normalize(String(row.name || '')) !== normalize(fact.name)) return row;
  return { ...row, name: row.name + ' ' + fact.suffix };
}

// Referencias informativas aisladas de las canastas y el optimizador.
// Sólo las dos papas a granel tienen una conversión comprobada (2 × 500 g).
const references: [string, string, string, RegExp, string, number?][] = [
  ['papa 1 kg', 'Jumbo','261029-KG',/^papa granel$/, '1 kg a granel, precio por 500 g', 2],
  ['papa 1 kg', 'Santa Isabel','3566',/^papa granel$/, '1 kg a granel, precio por 500 g', 2],
  ['yogurt natural 1 kg','Unimarc','83430',/^yoghurt soprole 1\+1 natural botella 1 kg$/, 'línea 1+1 en botella'],
  ['quesillo 320 g','Unimarc','4377',/^quesillo colun sin sal pote 320 g$/, 'versión sin sal'],
  ['cilantro','Unimarc','302',/^cilantro 1 un$/, 'atado sin peso confirmado'],
  ['champinones 200 g','Lider','00780954240016',/^champinones portobello bandeja,? 200 g$/, 'variedad portobello'],
  ['pechuga de pollo 1 kg','Lider','00789151555199',/^pollo pechuga congelada 1 kg$/, 'sin confirmar si tiene hueso'],
  ['galletas de soda 180 g','Santa Isabel','4337',/^galletas soda selz bajo en sodio 180 g$/, 'versión baja en sodio'],
  ['cereal de maiz 500 g','Tottus','110607091',/^cereal de maiz azucarado tottus 500 g$/, 'versión azucarada'],
  ['cloro 1 l','Jumbo','2049465',/^cloro adclean destructor de hongos, virus y bacterias no toxico 1 l$/, 'fórmula especializada, revisar uso y concentración'],
];

export function referenceSkus(terms: string[]) {
  return references.filter(([term]) => terms.includes(term)).map(r => r[2]);
}

export function catalogReferences(term: string, rows: Record<string, unknown>[], quantity: number) {
  return references.flatMap(([key, store, sku, pattern, reason, factor]) => {
    if (key !== term) return [];
    const row = rows.find(r => r.store === store && r.sku === sku && pattern.test(foldAccents(String(r.name))));
    if (!row || !(Number(row.price) > 0) || row.in_stock !== true
      || !Number.isFinite(Date.parse(String(row.last_seen_at)))) return [];
    const count = factor ? factor * quantity : 1;
    return [{ store, name: String(row.name), reason, count, price: Number(row.price),
      amount: count * Number(row.price), byWeight: Boolean(factor), fetchedAt: String(row.last_seen_at) }];
  });
}
