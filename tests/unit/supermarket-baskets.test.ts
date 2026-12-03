import { describe, expect, it } from 'vitest';
import {
  buildBasketComparison,
  needsProduceQuantityReview,
  HIDDEN_SUPERMARKET_STORES,
  SUPERMARKET_STORES,
} from '@/lib/supermarket/basket';

function row(store: string, name: string, price: number) {
  return {
    id: `${store}-${name}`,
    store,
    name,
    brand: null,
    product_url: `https://example.com/${store}/${name}`,
    image_url: null,
    price,
    list_price: null,
    in_stock: true,
    last_seen_at: '2026-07-22T12:00:00.000Z',
    ...(store === 'Lider' ? { sku: '00780000000001', offer_id: 'offer-1' } : {}),
  };
}

describe('buildBasketComparison', () => {
  it('chooses the cheapest complete basket instead of mixing stores', () => {
    const result = buildBasketComparison(['arroz', 'leche'], {
      arroz: [
        row('Jumbo', 'Arroz premium 1 kg', 1600),
        row('Lider', 'Arroz económico 1 kg', 1300),
      ],
      leche: [
        row('Jumbo', 'Leche entera 1 L', 1000),
        row('Lider', 'Leche entera 1 L', 1500),
      ],
    });

    expect(result.recommended?.store).toBe('Jumbo');
    expect(result.recommended?.subtotal).toBe(2600);
    expect(result.recommended?.items).toHaveLength(2);
    expect(new Set(result.recommended?.items.map(item => item.store))).toEqual(new Set(['Jumbo']));
  });

  it('preserves the retailer image in the selected product', () => {
    const imageUrl = 'https://jumbocl.vteximg.com.br/arquivos/ids/196704-250-250/arroz.jpg';
    const result = buildBasketComparison(['arroz'], {
      arroz: [{ ...row('Jumbo', 'Arroz premium 1 kg', 1600), image_url: imageUrl }],
    });

    expect(result.recommended?.items[0].imageUrl).toBe(imageUrl);
  });

  it('does not mark an incomplete basket ready for checkout', () => {
    const result = buildBasketComparison(['arroz', 'leche'], {
      arroz: [row('Jumbo', 'Arroz premium 1 kg', 1600)],
      leche: [row('Lider', 'Leche entera 1 L', 1000)],
    });

    expect(result.recommended).toBeNull();
    expect(result.bestAvailable?.complete).toBe(false);
    expect(result.bestAvailable?.missingTerms).toHaveLength(1);
  });

  it('does not call a Lider basket complete when its cart identifiers are missing', () => {
    const result = buildBasketComparison(['leche'], {
      leche: [{
        ...row('Lider', 'Leche entera 1 L', 1000),
        sku: undefined,
        offer_id: undefined,
      }],
    });

    expect(result.recommended).toBeNull();
    expect(result.comparisons.find(basket => basket.store === 'Lider')).toMatchObject({
      complete: false,
      coveredCount: 0,
      missingTerms: ['leche'],
    });
  });

  it('compares equivalent package sizes across stores', () => {
    const result = buildBasketComparison(['leche'], {
      leche: [
        row('Jumbo', 'Leche chocolate 200 ml', 500),
        row('Jumbo', 'Leche entera 1 L', 1100),
        row('Lider', 'Leche entera 1 L', 1000),
        row('Santa Isabel', 'Leche entera 1 L', 1200),
      ],
    });

    expect(result.recommended?.store).toBe('Lider');
    expect(result.recommended?.items[0].name).toContain('1 L');
  });

  it('elige la cadena con la canasta completa mas barata', () => {
    const result = buildBasketComparison(['arroz', 'leche'], {
      arroz: [row('Jumbo', 'Arroz 1 kg', 1500), row('Unimarc', 'Arroz 1 kg', 900)],
      leche: [row('Jumbo', 'Leche 1 L', 1200), row('Unimarc', 'Leche 1 L', 1000)],
    });

    expect(result.recommended?.store).toBe('Unimarc');
    expect(result.recommended?.subtotal).toBe(1900);
  });

  it('counts a 12-unit egg tray as one pack for a request of 12 eggs', () => {
    const result = buildBasketComparison(['huevos'], {
      huevos: [row('Santa Isabel', 'Huevos blancos grandes 12 un.', 3000)],
    }, { huevos: 12 });

    expect(result.recommended?.items[0]).toMatchObject({
      requestedQuantity: 12,
      quantity: 1,
      packUnits: 12,
      suppliedQuantity: 12,
      lineTotal: 3000,
    });
  });

  it('counts individual marraquetas in the pack instead of buying eight packs', () => {
    const result = buildBasketComparison(['marraquetas'], {
      marraquetas: [row('Santa Isabel', 'Pan Marraqueta 480 g 4 un', 5020)],
    }, { marraquetas: 8 });

    expect(result.recommended?.items[0]).toMatchObject({
      quantity: 2,
      packUnits: 4,
      suppliedQuantity: 8,
      lineTotal: 10040,
    });
  });

  it('does not turn four individual potatoes into four two-kilo bags', () => {
    expect(needsProduceQuantityReview('Papas pequeñas malla 2 Kg', 'papas', 4, undefined)).toBe(true);
    expect(needsProduceQuantityReview('Papas granel 500 g', 'papas', 4, undefined)).toBe(true);
    expect(needsProduceQuantityReview('Papa granel 1 un', 'papas', 4, undefined)).toBe(false);
    const result = buildBasketComparison(['papas'], {
      papas: [row('Unimarc', 'Papas pequeñas malla 2 Kg', 2890)],
    }, { papas: 4 });
    expect(result.recommended).toBeNull();
    expect(result.comparisons.find(basket => basket.store === 'Unimarc')?.missingTerms).toEqual(['papas']);
  });

  it('prefers the relevant product over a cheaper secondary mention', () => {
    const result = buildBasketComparison(['pechuga de pollo'], {
      'pechuga de pollo': [
        { ...row('Unimarc', 'Alimento gato sabor pechuga de pollo 85 g', 500), match_relevance: 70 },
        { ...row('Unimarc', 'Pechuga de pollo deshuesada 700 g', 5000), match_relevance: 140 },
      ],
    });

    expect(result.recommended?.items[0].name).toBe('Pechuga de pollo deshuesada 700 g');
  });

  it('buys enough measured packs to cover requested kilograms', () => {
    const result = buildBasketComparison(['papas'], {
      papas: [{ ...row('Unimarc', 'Papa Mix Bolsa 650 g', 1790), match_relevance: 140 }],
    }, { papas: 3 }, { papas: 'kg' });

    expect(result.recommended?.items[0]).toMatchObject({
      requestedQuantity: 3,
      requestedUnit: 'kg',
      quantity: 5,
      suppliedQuantity: 3.25,
      lineTotal: 8950,
    });
  });
  it('compares different pack sizes by the full measured quantity requested', () => {
    const result = buildBasketComparison(['detergente en polvo'], {
      'detergente en polvo': [
        row('Lider', 'Detergente en polvo 700 g', 2590),
        row('Unimarc', 'Detergente en polvo 2.5 kg', 5090),
        row('Jumbo', 'Detergente en polvo 2.5 kg', 5190),
        row('Santa Isabel', 'Detergente en polvo 2.5 kg', 5290),
      ],
    }, { 'detergente en polvo': 700 }, { 'detergente en polvo': 'g' });

    expect(result.recommended?.store).toBe('Lider');
    expect(result.recommended?.items[0]).toMatchObject({
      requestedQuantity: 700,
      quantity: 1,
      suppliedQuantity: 700,
      lineTotal: 2590,
    });
  });

  it('does not truncate gram requests when calculating required packs', () => {
    const result = buildBasketComparison(['leche en polvo'], {
      'leche en polvo': [row('Unimarc', 'Leche en polvo 300 g', 3790)],
    }, { 'leche en polvo': 800 }, { 'leche en polvo': 'g' });

    expect(result.recommended?.items[0]).toMatchObject({
      requestedQuantity: 800,
      quantity: 3,
      suppliedQuantity: 900,
      lineTotal: 11370,
    });
  });

  it('rejects incompatible or unprovable package units for measured requests', () => {
    const result = buildBasketComparison(['yogur'], {
      yogur: [
        row('Unimarc', 'Yogur griego 150 g', 570),
        row('Unimarc', 'Yogur bebible 1 L', 2500),
        row('Lider', 'Yogur familiar', 1200),
      ],
    }, { yogur: 1 }, { yogur: 'l' });

    expect(result.recommended?.store).toBe('Unimarc');
    expect(result.recommended?.items[0].name).toBe('Yogur bebible 1 L');
    expect(result.comparisons.find(basket => basket.store === 'Lider')).toMatchObject({
      coveredCount: 0,
      subtotal: 0,
      items: [],
      missingTerms: ['yogur'],
    });
  });

  it.each([...SUPERMARKET_STORES])(
    'permite que %s gane cuando tiene la canasta completa disponible',
    store => {
      const result = buildBasketComparison(['arroz'], {
        arroz: [row(store, 'Arroz grado 2 bolsa 1 kg', 1200)],
      });

      expect(result.recommended?.store).toBe(store);
      expect(result.comparisons).toHaveLength(SUPERMARKET_STORES.length);
      expect(new Set(result.comparisons.map(basket => basket.store)))
        .toEqual(new Set(SUPERMARKET_STORES));
    },
  );

  // Se siguen scrapeando, pero no deben aparecer en la comparacion.
  it.each([...HIDDEN_SUPERMARKET_STORES])(
    'deja %s fuera de la comparacion aunque tenga precio vigente',
    store => {
      const result = buildBasketComparison(['arroz'], {
        arroz: [row(store, 'Arroz grado 2 bolsa 1 kg', 900)],
      });

      expect(result.comparisons.map(basket => basket.store)).not.toContain(store);
      expect(result.recommended?.store).not.toBe(store);
    },
  );

  it('uses a household-size dairy milk for a generic milk request', () => {
    const result = buildBasketComparison(['leche'], {
      leche: [
        row('Jumbo', 'Leche Soprole Avena con Manzana 200 ml', 570),
        row('Jumbo', 'Leche entera 1 L', 1090),
        row('Lider', 'Leche descremada 900 ml', 990),
        row('Santa Isabel', 'Bebida vegetal de almendras 1 L', 1890),
      ],
    });

    expect(result.recommended?.store).toBe('Lider');
    expect(result.recommended?.items[0].name).toBe('Leche descremada 900 ml');
    expect(result.comparisons.flatMap(basket => basket.items).map(item => item.name)).not.toContain(
      'Leche Soprole Avena con Manzana 200 ml',
    );
  });

  it('uses a raw household-size chicken breast instead of a cooked snack pack', () => {
    const result = buildBasketComparison(['pechuga de pollo'], {
      'pechuga de pollo': [
        row('aCuenta', 'Pechuga de Pollo Cocida Bolsa 150 g PF', 2490),
        row('aCuenta', 'Pechuga de Pollo Deshuesada 700 g', 5590),
        row('Jumbo', 'Pechuga de Pavo Cocida 125 g', 3090),
      ],
    });

    expect(result.recommended?.store).toBe('aCuenta');
    expect(result.recommended?.items[0].name).toBe('Pechuga de Pollo Deshuesada 700 g');
  });

  it('rejects tiny or unrelated products for a generic asado list', () => {
    const result = buildBasketComparison(['carne', 'longanizas', 'bebidas'], {
      carne: [
        row('Santa Isabel', 'Carne Molida Chilenaza Congelada 125 g', 790),
        row('Santa Isabel', 'Carne Molida Vacuno 10% Grasa 500 g', 5590),
      ],
      longanizas: [
        row('Santa Isabel', 'Longaniza Schwencke 250 g', 2990),
        row('Santa Isabel', 'Longaniza Angus La Preferida 500 g', 4990),
      ],
      bebidas: [
        row('Santa Isabel', 'Bebida Lactea Yogu Yogu Chirimoya 200 ml', 630),
        row('Santa Isabel', 'Bebida Coca-Cola Original 2 L', 2190),
      ],
    });

    expect(result.recommended?.items.map(item => item.name)).toEqual([
      'Carne Molida Vacuno 10% Grasa 500 g',
      'Longaniza Angus La Preferida 500 g',
      'Bebida Coca-Cola Original 2 L',
    ]);
  });

  it('builds the complete six-product Jumbo asado basket with measured quantities', () => {
    const terms = ['carne molida de vacuno', 'longanizas', 'cebollas', 'papas', 'tomates', 'bebida cola'];
    const result = buildBasketComparison(terms, {
      'carne molida de vacuno': [row('Jumbo', 'Carne Molida de Vacuno Congelada 10% Grasa 500 g', 5890)],
      longanizas: [row('Jumbo', 'Longaniza Angus La Preferida 500 g', 4990)],
      cebollas: [row('Jumbo', 'Cebolla Malla 1 kg', 1870)],
      papas: [row('Jumbo', 'Papa Malla 2 kg', 2990)],
      tomates: [row('Jumbo', 'Tomate Larga Vida Malla 1 kg', 1990)],
      'bebida cola': [row('Jumbo', 'Bebida Coca-Cola Original 2 L', 2590)],
    }, {
      'carne molida de vacuno': 500,
      longanizas: 500,
      cebollas: 1,
      papas: 2,
      tomates: 500,
      'bebida cola': 2,
    }, {
      'carne molida de vacuno': 'g',
      longanizas: 'g',
      cebollas: 'kg',
      papas: 'kg',
      tomates: 'g',
      'bebida cola': 'l',
    });

    expect(result.recommended).toMatchObject({
      store: 'Jumbo',
      complete: true,
      coveredCount: 6,
      missingTerms: [],
    });
    expect(result.recommended?.items).toHaveLength(6);
  });

  it('does not silently swap generic carne molida for chicken mince', () => {
    const withBeef = buildBasketComparison(['carne molida'], {
      'carne molida': [
        row('aCuenta', 'Carne Molida Pollo 400 g Ariztia', 4944),
        row('aCuenta', 'Carne Molida Vacuno 4% 500 g', 6180),
      ],
    }, { 'carne molida': 500 }, { 'carne molida': 'g' });

    expect(withBeef.recommended?.items[0].name).toBe('Carne Molida Vacuno 4% 500 g');
    expect(withBeef.recommended?.items[0].name).not.toMatch(/pollo/i);
  });

  it('leaves carne molida missing rather than substituting pollo', () => {
    const onlyChicken = buildBasketComparison(['carne molida'], {
      'carne molida': [row('aCuenta', 'Carne Molida Pollo 400 g Ariztia', 4944)],
    }, { 'carne molida': 500 }, { 'carne molida': 'g' });

    expect(onlyChicken.recommended).toBeNull();
    expect(onlyChicken.comparisons.flatMap(basket => basket.items).map(item => item.name).join())
      .not.toMatch(/pollo/i);
  });
});
