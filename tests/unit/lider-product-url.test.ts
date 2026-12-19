import { expect, it } from 'vitest';
import { productUrlForStore } from '@/lib/supermarket/productUrl';

it.each([
  ['Leche-Entera-Natural-Caja-1-l-1-L', '00780292077754'],
  ['leche/leche-entera-natural-caja', '00780292080185'],
  ['Bebida-Coca-Cola-Original-Botella-Desechable-1-5-L', '00780161000162'],
  ['Arroz-Grado-1-Grano-Largo-Bolsa-1-kg', '00780142025014'],
])('conserva la ficha y el código de %s', (slug, sku) => {
  const path = '/ip/' + slug + '/' + sku;
  const expected = 'https://www.lider.cl' + path;
  for (const url of [path, 'https://super.lider.cl' + path + '?athbdg=L1300', expected]) {
    expect(productUrlForStore('Lider', url, sku)).toBe(expected);
  }
});

it.each([
  '/ip/producto/0001', '/ip/0001', '/ip/leche/0002', '/ip/otra%2Fficha/0001',
  '/ip/otra%2Fcategoria/leche/0001',
  'https://lider.cl.example.com/ip/leche/0001', 'https://user@lider.cl/ip/leche/0001',
  'http://www.lider.cl/ip/leche/0001', '/search?q=leche', undefined,
])('omite fichas no verificables (%s)', url => {
  expect(productUrlForStore('Lider', url, '0001')).toBeUndefined();
});
