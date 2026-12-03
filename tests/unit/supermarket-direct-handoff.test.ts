import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  prepareDirectCartHandoff,
  supportsDirectCartHandoff,
} from '@/lib/supermarket/directHandoff';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('direct supermarket cart handoff', () => {
  it('does not claim an unverifiable direct Lider handoff', async () => {
    expect(supportsDirectCartHandoff('Lider')).toBe(false);
    const result = await prepareDirectCartHandoff('Lider', [{
      id: 'leche',
      name: 'Leche 1 L',
      requestedTerm: 'leche',
      quantity: 1,
      sku: '00780292000009',
      offerId: '5105',
    }]);

    expect(result).toMatchObject({
      supported: false,
      mode: 'unavailable',
      plannedCount: 0,
      missingItems: [],
    });
    expect(result.cartUrl).toBeUndefined();
  });

  it('builds an official VTEX checkout link with live SKU and seller', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{
      productName: 'Arroz Pregraneado 1 kg',
      items: [{
        itemId: '111151',
        nameComplete: 'Arroz Pregraneado 1 kg',
        sellers: [{
          sellerId: '1',
          commertialOffer: { AvailableQuantity: 50, Price: 2_150 },
        }],
      }],
    }]), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const result = await prepareDirectCartHandoff('Santa Isabel', [{
      id: 'arroz-1',
      name: 'Arroz Pregraneado 1 kg',
      requestedTerm: 'arroz',
      quantity: 2,
      sku: '111151',
      productUrl: 'https://www.santaisabel.cl/arroz-pregraneado/p',
    }]);

    expect(result.supported).toBe(true);
    expect(result.plannedCount).toBe(1);
    // Carro precargado oficial de Cencosud (openapi buildCartUrl), no el checkout de VTEX.
    expect(result.cartUrl).toBe('https://www.santaisabel.cl/?sku=111151&qty=2');
    expect(result.missingItems).toEqual([]);
  });

  it('Jumbo usa su carro precargado oficial en www.jumbo.cl (22-11-2026)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{
      productName: 'Arroz 1 kg',
      items: [{ itemId: '1716104', nameComplete: 'Arroz 1 kg', sellers: [{ sellerId: '1', commertialOffer: { AvailableQuantity: 9, Price: 2_430 } }] }],
    }]), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const result = await prepareDirectCartHandoff('Jumbo', [
      { id: 'arroz-1', name: 'Arroz 1 kg', requestedTerm: 'arroz', quantity: 2, sku: '1716104', productUrl: 'https://www.jumbo.cl/arroz/p' },
    ]);
    expect(result.supported).toBe(true);
    expect(result.cartUrl).toBe('https://www.jumbo.cl/?sku=1716104&qty=2');
  });

  it('resolves the Shopify variant instead of using a barcode as cart id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      variants: [{ id: 48_766_781_227_265, sku: '7801234567890', available: true }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const result = await prepareDirectCartHandoff('Irurzun', [{
      id: 'fideos-1',
      name: 'Fideos Sopa Misol',
      requestedTerm: 'fideos',
      quantity: 3,
      sku: '7801234567890',
      productUrl: 'https://irurzun.cl/products/fideos-sopa-carne-misol-12x65g',
    }]);

    expect(result.cartUrl).toBe('https://irurzun.cl/cart/48766781227265:3');
    expect(result.plannedCount).toBe(1);
  });

  it('no sustituye por otro producto cuando el precio se aleja del cotizado', async () => {
    // El sku cotizado no aparece disponible, asi que cae a buscar por nombre.
    // "Avena Quaker tradicional" contiene todas las palabras esperadas, o sea
    // puntua 1.0, pero cuesta $1.000 mas: es otro producto.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{
      productName: 'Avena Quaker tradicional 700 g',
      items: [{
        itemId: '888888',
        nameComplete: 'Avena Quaker tradicional 700 g',
        sellers: [{ sellerId: '1', commertialOffer: { AvailableQuantity: 40, Price: 2_790 } }],
      }],
    }]), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const result = await prepareDirectCartHandoff('Santa Isabel', [{
      id: 'avena-1',
      name: 'Avena Tradicional 700 g',
      requestedTerm: 'avena',
      quantity: 1,
      sku: '111111',
      price: 1_790,
      productUrl: 'https://www.unimarc.cl/avena-tradicional/p',
    }]);

    expect(result.supported).toBe(false);
    expect(result.plannedCount).toBe(0);
    expect(result.missingItems).toEqual(['Avena Tradicional 700 g']);
  });

  it('recupera un SKU desactualizado solo con la ficha oficial y un nombre exacto', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{
      productName: 'Avena Tradicional 700 g',
      items: [{
        itemId: '888888',
        nameComplete: 'Avena Tradicional 700 g',
        sellers: [{ sellerId: '1', commertialOffer: { AvailableQuantity: 40, Price: 1_900 } }],
      }],
    }]), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const result = await prepareDirectCartHandoff('Santa Isabel', [{
      id: 'avena-1',
      name: 'Avena Tradicional 700 g',
      requestedTerm: 'avena',
      quantity: 1,
      sku: '111111',
      price: 1_790,
      productUrl: 'https://www.santaisabel.cl/avena-tradicional/p',
    }]);

    expect(result.supported).toBe(true);
    expect(result.cartUrl).toContain('sku=888888');
    expect(result.missingItems).toEqual([]);
  });

  it('reports stores without an official direct checkout link', async () => {
    const result = await prepareDirectCartHandoff('Tottus', [{
      id: 'item-1',
      name: 'Arroz',
      requestedTerm: 'arroz',
      quantity: 1,
    }]);

    expect(result).toMatchObject({ supported: false, mode: 'unavailable', store: 'Tottus' });
  });
});

describe('Cencosud checkout cannot silently replace the signed-off product', () => {
  const candidate = (id: string, name: string, stock: number, sellerId = '1') => ({
    productName: name,
    items: [{ itemId: id, nameComplete: name, sellers: [{ sellerId, commertialOffer: { AvailableQuantity: stock, Price: 2150 } }] }],
  });

  it('omits insufficient quantities, ambiguous variants, and unsupported seller IDs', async () => {
    const name = 'Arroz escogido 1 kg';
    for (const rows of [[candidate('selected', name, 1)], [candidate('selected', name, 9, '23')], [candidate('similar-one', name, 9), candidate('similar-two', name, 9)]]) {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(rows)));
      const result = await prepareDirectCartHandoff('Santa Isabel', [{
        id: 'arroz', name, requestedTerm: 'arroz', quantity: 2, sku: 'selected',
        productUrl: 'https://www.santaisabel.cl/arroz-escogido/p',
      }]);
      expect(result).toMatchObject({ supported: false, plannedCount: 0, missingItems: [name] });
    }
  });
});

describe('Unimarc anonymous cart transfer', () => {
  const id = '0123456789abcdef0123456789abcdef';
  const item = { id: '1', name: 'Arroz sushi Tucapel 400 g', requestedTerm: 'arroz', quantity: 1, sku: '3817', price: 3450 };
  const other = { id: '2', name: 'Arroz paella Tucapel 1 Kg', requestedTerm: 'arroz', quantity: 2, sku: '12335', price: 3550 };
  const selected = [item, other];
  const rows = selected.map((s) => ({ id: s.sku, seller: '1', quantity: s.quantity, availability: 'available' }));
  const offer = (s: typeof item, sku = s.sku) => ({
    productName: s.name,
    items: [{ itemId: sku, sellers: [{ sellerId: '1', commertialOffer: { AvailableQuantity: 8, Price: s.price } }] }],
  });

  function mockCart(returned = rows, fresh = { orderFormId: id, loggedIn: false, items: [] as unknown[] }) {
    const fetcher = vi.fn(async (url: string, _init: RequestInit) => {
      if (url.includes('forceNewCart=true')) return Response.json(fresh);
      if (url.includes('/items?sc=1')) return Response.json({ orderFormId: id, loggedIn: false, items: returned });
      const s = selected.find(x => url.endsWith('skuId:' + x.sku) || url.endsWith(encodeURIComponent(x.name)));
      return Response.json(s ? [offer(s)] : []);
    });
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
  }

  it('opens the first-party VTEX transfer link only after verifying both products and quantities', async () => {
    const fetcher = mockCart();
    expect(supportsDirectCartHandoff('Unimarc')).toBe(true);
    const result = await prepareDirectCartHandoff('Unimarc', selected);
    expect(result).toMatchObject({
      supported: true, plannedCount: 2, missingItems: [], mode: 'direct_url',
      cartUrl: 'https://unimarc.vtexcommercestable.com.br/checkout/changeToAnonymousUser/' + id,
    });
    const post = fetcher.mock.calls.find(([url]) => url.includes('/items?sc=1'))?.[1];
    expect(JSON.parse(String(post?.body))).toEqual({
      orderItems: selected.map(s => ({ id: s.sku, seller: '1', quantity: s.quantity })),
    });
  });

  it('falls back instead of exposing an incomplete, unavailable, extra or wrong-quantity cart', async () => {
    for (const response of [
      [rows[0]], [rows[0], { ...rows[1], quantity: 1 }],
      [rows[0], { ...rows[1], availability: 'unavailable' }],
      [...rows, { ...rows[0], id: '5555' }],
    ]) {
      mockCart(response);
      const result = await prepareDirectCartHandoff('Unimarc', selected);
      expect(result).toMatchObject({ supported: false, plannedCount: 0 });
      expect(result.cartUrl).toBeUndefined();
    }
  });

  it('never writes to an existing or authenticated cart', async () => {
    const fetcher = mockCart(rows, { orderFormId: id, loggedIn: true, items: rows });
    const result = await prepareDirectCartHandoff('Unimarc', selected);
    expect(result.supported).toBe(false);
    expect(fetcher.mock.calls.some(([url]) => url.includes('/items?sc=1'))).toBe(false);
  });
});
