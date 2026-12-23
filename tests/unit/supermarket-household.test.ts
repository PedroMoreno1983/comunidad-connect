import { describe, expect, it } from 'vitest';
import { buildBasketComparison, isProductSuitableForRequest } from '@/lib/supermarket/basket';
import { parseGroupShoppingList } from '@/lib/supermarket/groupDomain';

function quote(input: string, name: string) {
  const [{term, quantity, unit}] = parseGroupShoppingList(input, true);
  return buildBasketComparison([term], {
    [term]: [{ name, store: 'Jumbo', price: 1000, pack_units: 1 }],
  }, { [term]: quantity }, unit ? { [term]: unit } : {}).comparisons.find(b => b.store === 'Jumbo')?.items[0];
}

describe('compras domésticas por contenido y variante', () => {
  it.each([
    ['servilletas 100 unidades', 'Servilletas de mesa 100 un'],
    ['80 toallas húmedas', 'Toallas Húmedas Babysec 80 un'],
    ['vienesas 5 unidades', 'Vienesa tradicional 5 un 250 g'],
    ['té negro 100 bolsitas', 'Té negro 100 bolsitas'],
    ['leche chocolatada 1 l', 'Leche Colun sabor chocolate 1 L'],
    ['tallarines 400 g', 'Tallarín N°77 400 g'],
    ['choclo en grano 340 g', 'Choclos Wasil 340 g neto'],
    ['espirales 400 g', 'Espiral 400 g'],
    ['pimentón rojo', 'Bandeja Pimentón Rojo 1 un'],
    ['carne molida 10% grasa 500 g', 'Carne molida vacuno 10% grasa 500 g'],
    ['agua mineral con gas 1500 ml', 'Agua mineral con gas 1,5 L'],
  ])('una sola presentación para %s', (input, name) => {
    expect(quote(input, name)).toMatchObject({quantity: 1, lineTotal: 1000});
  });

  it('conserva el multiplicador de envases explícito', () => {
    expect(quote('2 paquetes de servilletas de 100 unidades', 'Servilletas de mesa 100 un'))
      .toMatchObject({quantity: 2, lineTotal: 2000});
  });

  it.each([
    ['leche descremada 1 l', 'Leche descremada sin lactosa 1 L'],
    ['pimentón rojo', 'Semillas de Pimenton Rojo Brisol Huerto'],
    ['pimentón rojo', 'Potholder & Hot Pad Ritz Terry, 100% algodón, pimentón rojo, paquete de 2'],
    ['pimentón rojo', 'Guantes de cocina color pimentón rojo'],
    ['lechuga escarola', 'Lechuga escarola bandeja 2 un'],
    ['coliflor', 'Coliflor congelada 350 g'],
    ['queso gauda laminado 250 g', 'Queso gauda laminado sucedáneo 250 g'],
    ['carne molida 10% grasa 500 g', 'Carne molida vacuno 7% grasa 500 g'],
    ['hamburguesa de vacuno 100 g', 'Hamburguesa de vacuno y cerdo 100 g'],
    ['agua mineral con gas 1500 ml', 'Agua mineral sin gas 1,5 L'],
    ['té negro 100 bolsitas', 'Té negro 20 bolsitas'],
    ['servilletas 100 unidades', 'Servilletas mesa 200 un'],
    ['servilletas 100 unidades', 'Servilletas de satén 100 uds'],
    ['toallas húmedas 80 unidades', 'Toallas húmedas lata de 30 toallas'],
    ['vienesas 5 unidades', 'Vienesas 20 un 900 g'],
    ['filete de merluza 500 g', 'Filete Merluza Tempura a la Romana 500 g'],
    ['chocolate de leche 100 g', 'Chocolate de leche relleno con yogurt 100 g'],
  ])('evita sustituir %s por %s', (input, name) => {
    expect(quote(input, name)).toBeUndefined();
  });
  it('permite una variante expresamente indicada', () => {
    expect(isProductSuitableForRequest('Leche descremada sin lactosa 1 L', 'leche descremada sin lactosa 1 l', undefined)).toBe(true);
  });
});
