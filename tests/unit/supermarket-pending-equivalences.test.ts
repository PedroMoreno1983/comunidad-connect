import { describe, expect, it } from 'vitest';
import { buildBasketComparison, isProductSuitableForRequest } from '@/lib/supermarket/basket';
import { paperQuote } from '@/lib/supermarket/paper';
import { compareProduct } from '@/lib/supermarket/productComparison';

describe('46 observaciones de la canasta de diciembre', () => {
  it.each([
    ['harina sin polvos 1 kg', 'Harina sin polvos Collico para pan rústico 1 Kg'],
    ['quinoa 400 g', 'Quinoa Mediterránea Bolsa 400 g'],
    ['yogurt natural 1 kg', 'Yoghurt Soprole 1+1 natural botella 1 Kg'],
    ['quesillo 320 g', 'Quesillo Colun sin sal pote 320 g'],
    ['papa 1 kg', 'Papa Baby 1 kg'],
    ['papa 1 kg', 'Papa Baby 1 kg'],
    ['lechuga escarola', 'Lechuga Escarola'],
    ['pepino ensalada', 'Pepino Ensalada'],
    ['pepino ensalada', 'Pepino Ensalada'],
    ['pimenton rojo', 'Pimentón Rojo Morrón'],
    ['brocoli', 'Brócoli Purpura'],
    ['coliflor', 'Coliflor Romanesco Punto Azul'],
    ['champinones 200 g', 'Champiñones Portobello Bandeja 200 g'],
    ['pulpa de cerdo 1 kg', 'Pulpa de Cerdo Criolla Al Vacío Cerdo Supremo 1 Kg'],
    ['jugo de naranja 1 l', 'Jugo Naranja Valle Las Chilcas Vitamina 1 L'],
    ['jugo de naranja 1 l', 'Jugo Naranja Valle Las Chilcas Vitamina 1 L'],
    ['jugo de naranja 1 l', 'Jugo de Naranja Mix Sín Azúcar Guallarauco 1 L'],
    ['galletas de soda 180 g', 'Galletas Soda Selz Bajo en Sodio 180 g'],
    ['galletas de soda 180 g', 'Galletas Soda Selz Bajo en Sodio 180 g'],
    ['cereal de maiz 500 g', 'Cereal de Maíz Azucarado Tottus 500 g'],
    ['lavalozas 750 ml', 'Lavalozas Home Care Bio Concentrado 750 ml'],
    ['lavalozas 750 ml', 'Lavalozas Cocentrado 750 ml Wyn'],
    ['lavalozas 750 ml', 'Lavalozas Concentrado Desengrasante Biodegradable Fibro 750 ml'],
    ['cloro 1 l', 'Cloro Adclean Destructor de Hongos, Virus y Bacterias No Tóxico 1 L'],
    ['cloro 1 l', 'Cloro Concentrado Impeke Tradicional 1 Lt'],
    ['limpiador multiuso 900 ml', 'Limpiador de Piso Tremex Multiuso Aroma Bambú 900 cc – Limpieza Ecológica y Brillo Natural'],
    ['shampoo 400 ml', 'Shampoo Simond\'s Brillitos Argán 400 ml'],
    ['shampoo 400 ml', 'Shampoo Simond\'s Brillitos Argán 400 ml'],
    ['acondicionador 400 ml', 'Acondicionador Bebés Johnson\'s Ph Balanceado 400 ml'],
    ['pasta dental 90 g', 'Pasta dental Colgate Luminous White Brilliant 90 g'],
  ])('no confirma %s con %s', (term, name) => {
    expect(isProductSuitableForRequest(name, term, undefined)).toBe(false);
  });

  it.each([
    ['cilantro', 'Cilantro 1 un'],
    ['pechuga de pollo 1 kg', 'Pechuga Deshuesada de Pollo Sadia 1 kg'],
    ['pechuga de pollo 1 kg', 'Pollo Pechuga Congelada 1 kg'],
    ['carne molida 10 grasa 500 g', 'Carne molida 10% grasa vacuno corriente Fundo Río Alegre congelado 500 g'],
  ])('elige el formato común de %s antes que %s', (term, variant) => {
    const name = term === 'cilantro' ? 'Cilantro Bolsa 120 g'
      : term.includes('pollo') ? 'Pechuga de pollo deshuesada congelada 1 kg' : 'Carne molida vacuno 10% grasa 500 g';
    const { comparisons } = buildBasketComparison([term], { [term]: [
      { store: 'Jumbo', name, price: 500 },
      { store: 'Unimarc', name, price: 600 },
      { store: 'Tottus', name: variant, price: 200 },
    ] });
    expect(compareProduct(term, comparisons).offers.map(item => item.name)).toEqual([name, name]);
  });

  it.each([
    ['Papel Higiénico Confort Doble Hoja Rendiplus 18 m 4 un.', 4, 18, 2],
    ['Papel Higiénico Family Care Doble Hoja 22 m 4 un.', 4, 22, 2],
    ['Papel Higiénico Doble Hoja 20 Metros 4 Un', 4, 20, 2],
    ['Papel higiénico Nubelin doble hoja 4 un de 24 m', 4, 24, 2],
    ['Papel Higiénico Doble Hoja 20 Metros. 4 Un Confort', 4, 20, 2],
    ['Papel Higiénico Familiar 22 mts Soft 4 un', 4, 22, undefined],
    ['Toalla de Papel Favorita Estilo 24 m 2 un.', 2, 24, undefined],
    ['Toalla de Papel Favorita Estilo 24 m 2 un.', 2, 24, undefined],
    ['Toalla de Papel Nova 14m 2 Un', 2, 14, undefined],
    ['Toalla de papel Nubelin doble hoja 2 un de 26 m', 2, 26, 2],
    ['Toalla de Papel Nova 14m 2 Un Nova', 2, 14, undefined],
    ['Toalla de Papel Multiuso 22 mts Favorita 2 un', 2, 22, undefined],
  ] as const)('normaliza %s con la cantidad y el total efectivo', (name, count, metres, layers) => {
    const quote = paperQuote({ name, quantity: 2, lineTotal: 2000 });
    expect(quote?.rate).toBeCloseTo(2000 / (count * 2 * metres));
    expect(quote?.layers).toBe(layers);
    if (!layers) expect(quote?.note).toContain('solo referencia');
  });

  it.each([
    ['Shampoo Simond’s Neutro Sin Lágrimas 400 ml', 'Simonds'],
    ['Shampoo Manzanilla 400 ml', 'Simonds'],
    ['Acondicionador Hidratación Intensa 400 ml', "Johnson's"],
    ['Acondicionador Gotas de Brillo 400 ml', ''],
  ])('revisa también la línea infantil en %s', (name, brand) => {
    const term = name.split(' ')[0].toLowerCase() + ' 400 ml';
    expect(isProductSuitableForRequest(name, term, undefined, { brand })).toBe(false);
  });

  it('admite variantes pedidas y evita inventar metrajes', () => {
    expect(isProductSuitableForRequest('Shampoo Manzanilla 400 ml', 'shampoo 400 ml', undefined, { brand: 'Herbal Essences' })).toBe(true);
    expect(isProductSuitableForRequest('Quesillo sin sal 320 g', 'quesillo sin sal 320 g', undefined)).toBe(true);
    expect(paperQuote({ name: 'Papel higiénico doble hoja 4 un', quantity: 1, lineTotal: 990 })?.rate).toBeUndefined();
  });
});
