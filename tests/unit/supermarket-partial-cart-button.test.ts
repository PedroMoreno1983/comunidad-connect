import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { liderRows, progressKey, restoreLiderDraft } from '@/lib/supermarket/liderShopping';
vi.mock('@/lib/authContext', () => ({ useAuth: () => ({ user: null }) }));
import { RemoteCartButton } from '@/components/resident/supermarket/RemoteCartButton';
import type { SupermarketSearchCandidate } from '@/lib/types';

const item: SupermarketSearchCandidate = {
  id: 'milk', name: 'Leche entera 1 L', requestedTerm: 'leche entera',
  requestedQuantity: 1, quantity: 1, packUnits: 1, suppliedQuantity: 1,
  price: 1000, lineTotal: 1000, store: 'Lider', sku: 'sku', offerId: 'offer',
};

describe('partial supermarket cart', () => {
  it('restores manual Lider selections and rejects corrupt or mixed drafts', () => {
    expect(restoreLiderDraft(JSON.stringify([item]))).toEqual([item]);
    expect(restoreLiderDraft('invalid')).toEqual([]);
    expect(restoreLiderDraft(JSON.stringify([item, { ...item, store: 'Jumbo' }]))).toEqual([]);
    expect(restoreLiderDraft(JSON.stringify([{ ...item, quantity: 0 }]))).toEqual([]);
  });
  it('keeps quantities and official product links visible without opening a remote session', () => {
    const html = renderToStaticMarkup(createElement(RemoteCartButton, {
      store: 'Lider', complete: true, items: [
        { ...item, quantity: 2, brand: 'Colun', sku: '00123', productUrl: 'https://super.lider.cl/ip/leche/00123?tracking=123' },
        { ...item, id: 'other', sku: '42', productUrl: 'https://super.lider.cl/ip/other/99' },
        { ...item, id: 'unsafe', productUrl: 'https://super.lider.cl.example.org/ip/milk/123' },
      ],
    }));
    expect(html).toContain('2 ×');
    expect(html).toContain('Leche entera 1 L · Colun');
    expect(html).toContain('Leche%20entera%201%20L%20Colun');
    expect(html).toContain('href="https://www.lider.cl/ip/leche/00123"');
    expect(html).not.toMatch(/tracking|example\.org|other\/99|<details/);
    expect(html.match(/href="https:\/\/www\.lider\.cl\/search\?q=/g)).toHaveLength(3);
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html).toContain('Solo pendientes');
    expect(html).toContain('Copiar lista con cantidades');
    expect(html).toContain('Abrir carro asistido en Líder');
    expect(html).toContain('Si la misma canasta sigue activa');
    expect(html).toContain('href="https://www.lider.cl/cart"');
  });
  it('isolates progress by resident, community, list and quantity, including duplicate products', () => {
    const keys = liderRows([item, item, { ...item, quantity: 3 }]).map(row => row.key);
    expect(new Set(keys).size).toBe(3);
    const key = progressKey('u', 'c', 'l', keys);
    expect(key).toBe(progressKey('u', 'c', 'l', [...keys].reverse()));
    expect(key).not.toBe(progressKey('v', 'c', 'l', keys));
    expect(key).not.toBe(progressKey('u', 'b', 'l', keys));
    expect(key).not.toBe(progressKey('u', 'c', 'm', keys));
    expect(key).not.toBe(progressKey('u', 'c', 'l', keys.slice(1)));
  });
  it('lets the buyer open available products in Lider', () => {
    const html = renderToStaticMarkup(createElement(RemoteCartButton, {
      store: 'Lider', items: [item], complete: false,
    }));
    expect(html).toContain('Abrir 1 producto disponible en Líder');
    expect(html).not.toMatch(/\sdisabled(?:=|>)/);
  });

  it('does not offer an empty cart handoff', () => {
    const html = renderToStaticMarkup(createElement(RemoteCartButton, {
      store: 'Lider', items: [], complete: false,
    }));
    expect(html).toMatch(/\sdisabled(?:=|>)/);
  });

  it('offers the Unimarc cart without promising that the fallback is automatic', () => {
    const html = renderToStaticMarkup(createElement(RemoteCartButton, {
      store: 'Unimarc', items: [item], complete: true,
    }));
    expect(html).toContain('Abrir carro en Unimarc');
    expect(html).toContain('Prefiero comprar en mi navegador');
  });
});
