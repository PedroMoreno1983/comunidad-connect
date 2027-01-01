import type { SupabaseClient } from '@supabase/supabase-js';
import { foldAccents } from '@/lib/supermarket/text';

type Amenity = { id: string; name: string };
const ARTICLES = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'un', 'una', 'al', 'en', 'para']);

/** Espacios que calzan con lo que escribió la persona, sin exigir tildes. Uno idéntico gana a los parecidos. */
export function matchAmenities<T extends { name?: unknown }>(rows: readonly T[], requested: unknown): T[] {
    const wanted = foldAccents(String(requested ?? '')).replace(/\s+/g, ' ');
    const words = wanted.split(' ').filter(word => word && !ARTICLES.has(word));
    if (!words.length) return [];
    const named = rows.map(row => ({ row, name: foldAccents(String(row.name ?? '')) }));
    const exact = named.filter(item => item.name === wanted || item.name === words.join(' '));
    if (exact.length) return exact.map(item => item.row);
    return named.filter(item => words.every(word => item.name.includes(word))).map(item => item.row);
}

/**
 * Un espacio común activo por su nombre (01-01-2027). Antes se tomaba el primero
 * que calzara: con "Cancha de futbolito" y "Cancha de tenis", "la cancha"
 * consultaba o reservaba una cualquiera. Si hay varios, se pregunta cuál.
 */
export async function findAmenity(admin: SupabaseClient, communityId: string, requested: unknown): Promise<
    { amenity: Amenity } | { error: string; espacios?: string[] }
> {
    const { data, error } = await admin
        .from('amenities')
        .select('id,name')
        .eq('community_id', communityId)
        .eq('is_active', true)
        .order('name', { ascending: true });
    if (error) return { error: 'No se pudo consultar el espacio común.' };
    const rows = (data ?? []) as Amenity[];
    const matches = matchAmenities(rows, requested);
    if (matches.length === 1) return { amenity: matches[0] };
    if (matches.length > 1) {
        return { error: 'Hay más de un espacio con ese nombre. Pregunta cuál y vuelve a llamar con el nombre completo.', espacios: matches.map(row => row.name) };
    }
    return { error: `No se encontró el espacio "${String(requested ?? '')}" en tu comunidad.`, espacios: rows.map(row => row.name) };
}
