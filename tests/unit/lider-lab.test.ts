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
  .map((sku, i) => ({ sku, offer_id: '00' + i, sales_unit: 'EACH', name: sku }));

it('rejects incomplete baskets', async () => {
  query.mockResolvedValue({ data: rows.slice(1) });
  expect(await getLiderLab()).toEqual([]);
});

it('preserves ordered identifiers and quantities in both QR scenarios', async () => {
  query.mockResolvedValue({ data: [...rows].reverse() });
  const attempts = await getLiderLab();
  expect(attempts).toHaveLength(2);
  expect(attempts[0].rid).not.toBe(attempts[1].rid);
  attempts.forEach(({ url, qr, rid }, i) => {
    expect(qr).toMatch(/^data:image\/png;base64,/);
    const link = new URL(url);
    expect(link.origin + link.pathname).toBe('https://super.lider.cl/cart');
    const payload = link.searchParams.get('shoppableAdsCartValue')!;
    expect(JSON.parse(Buffer.from(payload, 'base64').toString())).toEqual({
      rid, cd: rows.slice(0, i ? 1 : 3).map((row, j) => ({
        upc: row.sku, oid: row.offer_id, q: ['2', '1', '3'][j], qu: 'EACH',
      })),
    });
  });
});
