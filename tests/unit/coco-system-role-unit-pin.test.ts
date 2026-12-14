import { describe, expect, it, vi } from 'vitest';

const UNIT_A = '22222222-2222-4222-8222-222222222222';
const UNIT_B = '33333333-3333-4333-8333-333333333333';
const COMMUNITY = '11111111-1111-4111-8111-111111111111';

vi.mock('@/lib/supabase/supabaseAdmin', () => {
    const builder = (filters: Record<string, string> = {}) => ({
        select: () => builder(filters),
        eq: (column: string, value: string) => builder({ ...filters, [column]: value }),
        limit: async () => ({ data: [] }),
        maybeSingle: async () => ({ data: filters.id ? { id: filters.id } : null }),
    });
    return { supabaseAdmin: { from: () => builder() } };
});

import { scopedUnit } from '@/lib/coco/tools/shared';

describe('scopedUnit con rol system (eventos IoT)', () => {
    it('queda fijado a la unidad verificada por el servidor aunque el modelo pida otra', async () => {
        const ctx = { role: 'system', community_id: COMMUNITY, unit_id: UNIT_A };
        expect(await scopedUnit(ctx, UNIT_B)).toBe(UNIT_A);
    });

    it('la conserjería sigue pudiendo elegir otra unidad', async () => {
        const ctx = { role: 'concierge', community_id: COMMUNITY, unit_id: UNIT_A };
        expect(await scopedUnit(ctx, UNIT_B)).toBe(UNIT_B);
    });
});
