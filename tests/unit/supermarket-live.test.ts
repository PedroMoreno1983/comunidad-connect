import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractSupermarketTerms,
  extractQuantity,
  parseJumboProducts,
  parseLiderProducts,
  parseSantaIsabelProducts,
  parseTottusProducts,
  parseUnimarcProducts,
  searchLiveSupermarkets,
} from '@/lib/supermarket/live';
import { safeSupermarketProductImage } from '@/lib/supermarket/productImage';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('supermarket live catalog parsers', () => {
  it('extracts a bounded shopping list from natural language', () => {
    const terms = extractSupermarketTerms('Necesito comprar: arroz, leche y huevos');
    expect(terms.map(t => t.term)).toEqual(['arroz', 'leche', 'huevos']);
    expect(terms.every(t => t.quantity === 1)).toBe(true);
  });

  it('extracts quantities from natural language', () => {
    const terms = extractSupermarketTerms('5 kilos de arroz, 2 litros de leche');
    expect(terms[0].term).toBe('arroz');
    expect(terms[0].quantity).toBe(5);
    expect(terms[0].unit).toBe('kg');
    expect(terms[1].term).toBe('leche');
    expect(terms[1].quantity).toBe(2);
    expect(terms[1].unit).toBe('l');
  });

  it('extracts explicit brands and prioritizes them', () => {
    const terms = extractSupermarketTerms('leche Soprole, arroz Tucapel');
    expect(terms[0].term).toBe('leche');
    expect(terms[0].explicitBrand).toBe('soprole');
    expect(terms[1].term).toBe('arroz');
    expect(terms[1].explicitBrand).toBe('tucapel');
  });

  it('extractQuantity parses various formats', () => {
    expect(extractQuantity('5 kilos de arroz')).toEqual({ quantity: 5, unit: 'kg', cleanTerm: 'arroz' });
    expect(extractQuantity('2 litros de leche')).toEqual({ quantity: 2, unit: 'l', cleanTerm: 'leche' });
    expect(extractQuantity('3 unidades de pan')).toEqual({ quantity: 3, unit: 'un', cleanTerm: 'pan' });
    expect(extractQuantity('arroz')).toEqual({ quantity: 1, unit: 'un', cleanTerm: 'arroz' });
  });

  it('extracts fifteen independent products instead of truncating the list', () => {
    const products = [
      'arroz', 'leche', 'huevos', 'aceite', 'pan',
      'tomates', 'cebolla', 'papas', 'detergente', 'papel higienico',
      'cafe', 'azucar', 'sal', 'yogurt', 'avena',
    ];

    const result = extractSupermarketTerms(products.join(', '));

    expect(result).toHaveLength(15);
    expect(result[0].term).toBe('arroz');
    expect(result[14].term).toBe('avena');
  });

  it('reads Jumbo prices and offers from the public page state', () => {
    const state = {
      dehydratedState: {
        queries: [{
          state: {
            data: {
              products: [{
                brand: 'Banquete',
                items: [{ name: 'Arroz Banquete 1 kg', price: 1790, listPrice: 2530, stock: true }],
              }],
            },
          },
        }],
      },
    };
    const html = `<script type="application/json" id="__REACT_QUERY_STATE__">${JSON.stringify(state)}</script>`;

    expect(parseJumboProducts(html, 'arroz')).toEqual([{
      name: 'Arroz Banquete 1 kg',
      brand: 'Banquete',
      quantity: 1,
      price: 1790,
      store: 'Jumbo',
      isOffer: true,
      originalPrice: 2530,
      query: 'arroz',
    }]);
  });

  it('reads Santa Isabel prices from render data', () => {
    const renderData = {
      plp: {
        plp_products: {
          products: [{
            productName: 'Leche Entera 1 L',
            brand: 'Soprole',
            items: [{
              sellers: [{
                commertialOffer: { Price: 990, ListPrice: 1190, AvailableQuantity: 12 },
              }],
            }],
          }],
        },
      },
    };
    const serialized = JSON.stringify(JSON.stringify(renderData));
    const html = `<script>window.__renderData = ${serialized}</script>`;

    expect(parseSantaIsabelProducts(html, 'leche')[0]).toMatchObject({
      name: 'Leche Entera 1 L',
      brand: 'Soprole',
      price: 990,
      originalPrice: 1190,
      store: 'Santa Isabel',
      isOffer: true,
    });
  });

    it('reads Lider products and prices from JSON-LD', () => {
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      itemListElement: [{
        '@type': 'ListItem',
        item: {
          '@type': 'Product',
          name: 'Huevos blancos 12 un Lider',
          offers: { '@type': 'Offer', price: '2990', priceCurrency: 'CLP' },
        },
      }],
    };
    const html = `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`;

    expect(parseLiderProducts(html, 'huevos')[0]).toMatchObject({
      name: 'Huevos blancos 12 un Lider',
      price: 2990,
      store: 'Lider',
    });
  });

  it('reads Lider search results from __NEXT_DATA__ with sku and offerId', () => {
    const nextData = {
      props: {
        pageProps: {
          results: [{
            usItemId: '00780226400121',
            offerId: '973536',
            salesUnit: 'EACH',
            name: 'Avena Integral Multisemilla, 600 g',
            price: 2290,
            canonicalUrl: '/ip/cereales/00780226400121',
            image: 'https://i5.walmartimages.cl/asr/avena.jpeg',
          }],
        },
      },
    };
    const html = `<script id=__NEXT_DATA__ type=application/json>${JSON.stringify(nextData)}</script>`;

    expect(parseLiderProducts(html, 'avena')[0]).toMatchObject({
      name: 'Avena Integral Multisemilla, 600 g',
      price: 2290,
      store: 'Lider',
      sku: '00780226400121',
      offerId: '973536',
      salesUnit: 'EACH',
      productUrl: 'https://super.lider.cl/ip/cereales/00780226400121',
      imageUrl: 'https://i5.walmartimages.cl/asr/avena.jpeg',
    });
  });

  it('recovers the Lider SKU from a tracked product URL when JSON-LD omits it', () => {
    const jsonLd = {
      '@type': 'ItemList',
      itemListElement: [{ item: {
        '@type': 'Product',
        name: 'Leche Descremada Sin Lactosa Caja 200 ml Surlat',
        url: 'https://super.lider.cl/ip/leche/leche-descremada-sin-lactosa-caja/00780870950435?channable=tracked',
        offers: { price: '470' },
      } }],
    };
    const html = `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`;

    expect(parseLiderProducts(html, 'leche')[0]).toMatchObject({
      sku: '00780870950435',
      price: 470,
      productUrl: 'https://super.lider.cl/ip/leche/leche-descremada-sin-lactosa-caja/00780870950435',
    });
  });

  it('reads current Unimarc search cards and ignores bundle-only discounts', () => {
    const html = `
      <section id="shelf__vertical--arroz-oferta">
        <a href="/product/arroz-oferta"><img class="Shelf_defaultImgStyle__abc" src="https://img/arroz.jpg"></a>
        <p class="Shelf_brandText__abc">Nuestra Cocina</p>
        <p class="Shelf_nameProduct__abc">Arroz largo 1 kg</p>
        <p id="listPrice__offerPrice--discountprice-arroz">2 x $3.000</p>
        <p id="listPrice__offerPrice--listprice-arroz">$1.790 c/u</p>
      </section>`;

    expect(parseUnimarcProducts(html, 'arroz')[0]).toMatchObject({
      name: 'Arroz largo 1 kg',
      brand: 'Nuestra Cocina',
      price: 1790,
      store: 'Unimarc',
      isOffer: false,
      productUrl: 'https://www.unimarc.cl/product/arroz-oferta',
    });
  });

  it('reads Tottus prices from its public browse endpoint', () => {
    const payload = JSON.stringify({
      data: {
        results: [{
          displayName: 'Arroz Tottus G2 1 Kg',
          brand: 'TOTTUS',
          skuId: '110607035',
          url: 'https://www.tottus.cl/tottus-cl/articulo/110607034/arroz-tottus',
          mediaUrls: ['https://media.tottus.cl/arroz'],
          prices: [
            { type: 'internetPrice', crossed: false, price: ['890'] },
            { type: 'normalPrice', crossed: true, price: ['1.190'] },
          ],
        }],
      },
    });

    expect(parseTottusProducts(payload, 'arroz')[0]).toMatchObject({
      name: 'Arroz Tottus G2 1 Kg',
      brand: 'TOTTUS',
      price: 890,
      originalPrice: 1190,
      store: 'Tottus',
      isOffer: true,
      sku: '110607035',
    });
  });

  it('preserves the selected product image in the legacy live search result', async () => {
    const imageUrl = 'https://media.tottus.cl/tottusCL/110607035_1/public';
    const tottusPayload = JSON.stringify({
      data: {
        results: [{
          displayName: 'Arroz Tottus G2 1 Kg',
          brand: 'TOTTUS',
          skuId: '110607035',
          url: 'https://www.tottus.cl/tottus-cl/articulo/110607034/arroz-tottus',
          mediaUrls: [imageUrl],
          prices: [{ type: 'internetPrice', crossed: false, price: ['890'] }],
        }],
      },
    });

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      return new Response(url.includes('tottus.cl/s/browse') ? tottusPayload : '', {
        status: 200,
      });
    }));

    const result = await searchLiveSupermarkets('arroz');

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      name: 'Arroz Tottus G2 1 Kg',
      store: 'Tottus',
      imageUrl,
    });
    expect(safeSupermarketProductImage(result.items[0].imageUrl)).toBe(imageUrl);
  });
});
