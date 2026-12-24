import { expect, it } from 'vitest';
import { quoteQuality } from '@/lib/supermarket/quoteQuality';
import { compatibleAttributes } from '@/lib/supermarket/attributes';
import { FRESH_PRICE_AGE_MS } from '@/lib/supermarket/catalogGaps';

const now = Date.UTC(2026, 11, 24);
const stamp = (delta: number) => new Date(now + delta).toISOString();
const sample = (store: string, price: number) => ({
  store, price, name: 'Leche entera 1 L', brand: 'Colun', in_stock: true, last_seen_at: stamp(0),
});
const peers = [sample('Jumbo', 1000), sample('Santa Isabel', 1200)];

it('exige disponibilidad, precio en pesos y fecha dentro de la ventana', () => {
  const row = peers[0];
  const boundary = {...row, last_seen_at: stamp(-FRESH_PRICE_AGE_MS)};
  const result = quoteQuality([boundary, {...row, in_stock: false}, sample('Irurzun', 900),
    ...[Infinity, NaN, 0, -1, 0.1].map(p => sample('Lider', p)),
    ...['', 'ayer', stamp(300001), stamp(-FRESH_PRICE_AGE_MS - 1)].map(last_seen_at => ({...row, last_seen_at}))], now);
  expect(result.accepted).toEqual([boundary]);
  expect(result.rejected).toHaveLength(11);
});

it('aisla extremos por GTIN incluso con nombres diferentes y conserva las ofertas razonables', () => {
  for (const price of [1, 5000, 750]) {
    const rows = peers.map(r => ({...r, sku: '4006381333931'}));
    const other = {...sample('Unimarc', price), name: 'Leche Colun caja 1000 ml', sku: '4006381333931'};
    expect(quoteQuality([...rows, other], now).accepted).toEqual(price === 750 ? [...rows, other] : rows);
  }
});

it('sin GTIN exige nombre, marca, tamaño y dos tiendas independientes que concuerden', () => {
  const cheap = sample('Tottus', 100);
  expect(quoteQuality([...peers, cheap], now).accepted).toEqual(peers);
  for (const rows of [[peers[0], peers[0], cheap], [peers[0], sample('Lider', 2000), cheap],
    [...peers, {...cheap, pack_units: 2}], [...peers, {...cheap, brand: 'Otra'}],
    [...peers, {...cheap, name: 'Leche entera 200 ml'}]]) {
    expect(quoteQuality(rows, now).rejected).toEqual([]);
  }
});

it('separa el contenido por unidad del precio del paquete', () => {
  for (const name of ['Jabón 3 un de 90 g', 'Jabón 90 g 3 un', 'Jabón 3×90 g', 'Pack Jabón 3 u 90 g']) {
    const rows = [{...peers[0], name}];
    expect(quoteQuality(rows, now, 'jabón 90 g').accepted).toEqual([]);
    expect(quoteQuality(rows, now, 'pack jabón 90 g').accepted).toEqual(rows);
  }
  expect(quoteQuality([{...peers[0], name: 'Longaniza 4 un 500 g'}], now, 'longaniza 500 g').accepted).toHaveLength(1);
});

it.each([
  ['pan sin gluten', 'pan integral'], ['queso sin lactosa', 'queso normal'],
  ['galletas sin azúcar', 'galletas sin azúcares añadidos'],
  ['arroz orgánico', 'arroz'], ['mantequilla sin sal', 'mantequilla'],
  ['alimento perro adulto', 'alimento gato adulto'], ['alimento gato adulto', 'alimento gato cachorro'],
])('impide sustituir %s por %s', (term, name) => {
  expect(compatibleAttributes(term, name)).toBe(false);
  expect(compatibleAttributes(term, term)).toBe(true);
});
