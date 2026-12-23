import { expect, it } from 'vitest';
import { catalogReferences, withCatalogFacts } from '@/lib/supermarket/catalogFacts';
import { paperQuote } from '@/lib/supermarket/paper';
import { isProductSuitableForRequest } from '@/lib/supermarket/basket';
import { parseGroupShoppingList } from '@/lib/supermarket/groupDomain';

it.each([
  [
    "Jumbo",
    "2025110",
    "Toalla de Papel Favorita Estilo 24 m 2 un."
  ],
  [
    "Lider",
    "00780650040156",
    "Toalla de Papel Nova 14m 2 Un"
  ],
  [
    "Tottus",
    "155967373",
    "Toalla de Papel Multiuso 22 mts Favorita 2 un"
  ],
  [
    "Santa Isabel",
    "35253",
    "Toalla de Papel Favorita Estilo 24 m 2 un."
  ],
  [
    "Tottus",
    "153119318",
    "Papel Higiénico Familiar 22 mts Soft 4 un"
  ],
  [
    "aCuenta",
    "891014",
    "Toalla de Papel Nova 14m 2 Un Nova"
  ]
])('completa el papel verificado en %s, SKU %s', (store,sku,name) => {
  const row = withCatalogFacts({store, sku, name});
  expect(paperQuote({ name: String(row.name), lineTotal: 1200, quantity: 1 })?.layers).toBe(2);
  expect(withCatalogFacts({store, sku: 'otro', name}).name).toBe(name);
  expect(withCatalogFacts({store, sku, name: name + ' simple'}).name).toBe(name + ' simple');
});

it.each([
  ['Tottus','110622050','Lechuga Escarola','lechuga escarola'],
  ['Tottus','110622231','Pepino Ensalada','pepino ensalada'],
  ['Tottus','111865675','Pimentón Rojo Morrón','pimenton rojo'],
  ['Tottus','110623226','Brócoli','brocoli'],
  ['Tottus','111865555','Coliflor','coliflor'],
  ['Lider','00073017065167','Pepino Ensalada','pepino ensalada'],
  ['Lider','00780493001482','Limpiador Multiespacios Líquido Armonía Botella 900 ml','limpiador multiuso 900 ml'],
])('comprueba el formato por tienda y código %s %s', (store, sku, name, term) => {
  expect(isProductSuitableForRequest(String(withCatalogFacts({ store, sku, name }).name), term, undefined)).toBe(true);
});

it('separa referencias y evita usar el precio de medio kilo como kilo completo', () => {
  const row = { store: 'Jumbo', sku: '261029-KG', name: 'Papa Granel', in_stock: true, price: 1125, last_seen_at: new Date().toISOString() };
  expect(catalogReferences('papa 1 kg', [row], 1)[0]).toMatchObject({ amount: 2250, count: 2 });
  expect(catalogReferences('papa 1 kg', [{...row,in_stock:false}], 1)).toEqual([]);
  expect(catalogReferences('papa baby 1 kg', [row], 1)).toEqual([]);
});

it.each([
  ['piña','Piña en trozos congelados'], ['sandía','Agua Sandía Hibisco'],
  ['film plástico 30 m','Film plástico 20 m'], ['pilas AA 4 unidades','Pilas AAA 4 un'],
  ['pañales talla M 30 unidades','Pañales talla G 30 un'], ['ajo 3 unidades','Ajo 2 un'],
  ['zapallo italiano','Hamburguesa vegetal con zapallo italiano'],
])('no sustituye %s por %s', (input,name) => {
  const [request] = parseGroupShoppingList(input,true);
  expect(isProductSuitableForRequest(name,request.term,request.unit)).toBe(false);
});
