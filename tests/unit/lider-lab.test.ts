import { expect, it, vi } from 'vitest';
import LiderLabPage from '@/app/(dashboard)/admin/laboratorio-lider/page';
import { getLiderLab } from '@/lib/server/liderLab';

const { profile, query } = vi.hoisted(() => ({ profile: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: profile }));
vi.mock('next/navigation', () => ({ redirect: () => { throw Error('redirect'); } }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
  getSupabaseAdmin: () => ({
    from() { return this; }, select() { return this; }, eq() { return this; },
    gt() { return this; }, gte() { return this; }, in: query,
  }),
}));

it.each([null, 'resident', 'concierge', 'superadmin', 'admin'])('blocks unauthorized %s before catalog access', async role => {
  profile.mockResolvedValue(role && { role, community_id: role === 'admin' ? null : 'demo' });
  await expect(LiderLabPage()).rejects.toThrow('redirect');
  expect(query).not.toHaveBeenCalled();
});

const rows = ['00780292077754', '00780161000162', '00780142025014']
  .map((sku, i) => ({ sku, offer_id: '00' + i, sales_unit: 'EACH', name: sku,
    product_url: '/ip/leche/' + sku }));

it('blocks incomplete baskets without disabling independent tests', async () => {
  query.mockResolvedValue({ data: rows.slice(1) });
  const { attempts, prompts } = await getLiderLab();
  expect(prompts.every(p => !p.text)).toBe(true);
  expect(attempts.map(test => Boolean(test.qr))).toEqual([false, true, true, false, false, false, true, true, true]);
});

it('keeps the control clean and encodes the full basket only on experimental and web links', async () => {
  query.mockResolvedValue({ data: [...rows].reverse() });
  const { attempts, prompts } = await getLiderLab();
  expect(prompts.filter(p => p.text)).toHaveLength(4);
  expect(attempts).toHaveLength(9);
  expect(new Set(attempts.map(test => test.rid)).size).toBe(9);
  for (const { url, hint } of attempts.slice(6)) {
    const search = new URL(url);
    expect(search.origin + search.pathname).toBe('https://www.lider.cl/search');
    expect([...search.searchParams]).toEqual([['q', hint]]);
    expect(hint).toMatch(/Colun.*Coca-Cola.*Tucapel grado 1/s);
  }
  expect(attempts[7].hint.split('\n')).toHaveLength(3);
  expect(attempts[0].url).toBe('https://www.lider.cl/ip/leche/00780292077754');
  expect(attempts[1].url).toBe('https://www.lider.cl/search?q=leche+entera+colun+1+l');
  expect(attempts[2].url).toBe('https://www.lider.cl/carrito-listo');
  for (const test of attempts) expect(test.qr).toMatch(/^data:image\/png;base64,/);
  attempts.slice(3, 6).forEach(({ url, rid }, i) => {
    const link = new URL(url);
    expect(link.origin + link.pathname).toBe(i ? 'https://super.lider.cl/cart' : attempts[2].url);
    const payload = link.searchParams.get('shoppableAdsCartValue')!;
    expect(JSON.parse(Buffer.from(payload, 'base64').toString())).toEqual({
      rid, cd: rows.slice(0, i === 2 ? 1 : 3).map((row, j) => ({
        upc: row.sku, oid: row.offer_id, q: ['2', '1', '3'][j], qu: 'EACH',
      })),
    });
  });
});

it('creates five distinct instructions with exact units and leading zeros only in the SKU format', async () => {
  query.mockImplementationOnce((_: string, codes: string[]) => ({
    data: codes.map(sku => ({ sku, name: 'Producto ' + sku, sales_unit: 'EACH' })).reverse(),
  }));
  const { prompts } = await getLiderLab();
  expect(prompts).toHaveLength(5);
  expect(new Set(prompts.map(p => p.text)).size).toBe(5);
  expect(prompts.every(p => !p.missing && p.text.includes('sin sustituirlo'))).toBe(true);
  expect(prompts.slice(0, 4).every(p => p.units === 6 && p.count === 3)).toBe(true);
  expect(prompts[0].text).toContain('2 × Leche entera Colun 1 L');
  expect(prompts[1].text).toContain('3 | Arroz Tucapel grado 1');
  expect(prompts[1].text).not.toContain(rows[0].sku);
  for (const row of rows) expect(prompts[2].text).toContain(' | ' + row.sku);
  expect(prompts[3].text).toContain('¿Puedes');
  expect(prompts[4].text.split('\n').filter(line => /^\d+ \|/.test(line))).toHaveLength(15);
  expect(prompts[4].units).toBe(23);
});
