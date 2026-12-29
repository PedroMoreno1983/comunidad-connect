/** "¿Qué espacios puedo reservar?" lista todos los espacios de la comunidad, no solo el quincho. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const COMMUNITY = '0ec125f4-770a-42ec-9327-6a694af69787';
vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]>, filters: [] as Array<[string, string, unknown]> }));
vi.mock('@/lib/supabase/supabaseAdmin', () => {
    const from = (table: string) => {
        const query = {
            select: () => query,
            order: () => query,
            eq: (key: string, value: unknown) => { db.filters.push([table, key, value]); return query; },
            neq: () => query,
            then: (resolve: (value: unknown) => unknown) => resolve({ data: db.tables[table] ?? [], error: null }),
        };
        return query;
    };
    return { supabaseAdmin: { from }, getSupabaseAdmin: () => ({ from }) };
});

import { executeRentalsTool } from '@/lib/coco/tools/executors/rentals';

const user = { user_id: '8bca3842-a85c-4746-89d4-d2a3d45c3b9e', role: 'resident', community_id: COMMUNITY } as Parameters<typeof executeRentalsTool>[2];

describe('list_amenities', () => {
    beforeEach(() => {
        db.filters = [];
        db.tables = {
            amenities: [
                { id: 'a1', name: 'Quincho', description: 'Parrilla', max_capacity: 12, hourly_rate: '0.00' },
                { id: 'a2', name: 'Sala multiuso', description: null, max_capacity: 0, hourly_rate: '5000.00' },
            ],
            bookings: [{ amenity_id: 'a2', start_time: '10:00', end_time: '12:00' }],
        };
    });

    it('nombra todos los espacios activos de la comunidad', async () => {
        expect(await executeRentalsTool('list_amenities', {}, user)).toEqual({
            spaces: [
                { name: 'Quincho', description: 'Parrilla', max_capacity: 12, hourly_rate_clp: 0 },
                { name: 'Sala multiuso', description: null, max_capacity: null, hourly_rate_clp: 5000 },
            ],
        });
        expect(db.filters).toEqual([['amenities', 'community_id', COMMUNITY], ['amenities', 'is_active', true]]);
    });

    it('con fecha agrega la ocupación de cada uno', async () => {
        const result = await executeRentalsTool('list_amenities', { date: '2026-12-30' }, user) as { spaces: Array<{ occupied_slots: unknown[] }> };
        expect(result.spaces.map(space => space.occupied_slots)).toEqual([[], [{ start_time: '10:00', end_time: '12:00' }]]);
        expect(db.filters).toContainEqual(['bookings', 'community_id', COMMUNITY]);
    });

    it('avisa si no hay espacios y rechaza una fecha mal escrita', async () => {
        db.tables.amenities = [];
        expect(await executeRentalsTool('list_amenities', {}, user)).toMatchObject({ spaces: [] });
        expect(await executeRentalsTool('list_amenities', { date: 'mañana' }, user)).toHaveProperty('error');
    });
});
