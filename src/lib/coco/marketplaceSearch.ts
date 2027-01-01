import type { SupabaseClient } from '@supabase/supabase-js';
import { foldAccents } from '@/lib/supermarket/text';
import { partialListNote } from './listNotes';

const MAX_ITEMS = 300;
const SHOWN = 15;
const stem = (word: string) => word.replace(/(?<=[a-z]{3})(es|s)$/, '');

/**
 * Publicaciones disponibles de la comunidad (01-01-2027). Antes miraba solo el
 * título, exigía las tildes y cortaba en 5 sin decirlo. Sin texto, las más nuevas.
 */
export async function searchMarketplace(admin: SupabaseClient, communityId: string, query: unknown) {
    const { data, count, error } = await admin
        .from('marketplace_items')
        .select('id, title, description, price, category, status', { count: 'exact' })
        .eq('community_id', communityId)
        .eq('status', 'available')
        .order('created_at', { ascending: false })
        .limit(MAX_ITEMS);
    if (error) return { error: 'No se pudo buscar en el Marketplace.' };
    const words = foldAccents(typeof query === 'string' ? query : '').split(/[^a-z0-9]+/).filter(word => word.length > 2).map(stem);
    const rows = (data ?? []) as Record<string, unknown>[];
    const matches = rows.filter(row => {
        const text = foldAccents([row.title, row.description, row.category].filter(Boolean).join(' '));
        return words.every(word => text.includes(word));
    });
    const items = matches.slice(0, SHOWN);
    return {
        total: words.length ? matches.length : count ?? matches.length,
        items,
        note: partialListNote(items.length, words.length ? matches.length : count ?? matches.length)
            ?? (items.length ? undefined : words.length ? 'Ninguna publicación disponible calza con eso.' : 'No hay publicaciones disponibles.'),
    };
}
