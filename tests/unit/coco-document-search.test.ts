/** Búsqueda por tema en los documentos de la comunidad: sinónimos, orden y extractos. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({ documents: [] as object[], pages: [] as object[], search: vi.fn(), visible: vi.fn() }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({
        from(table: string) {
            const builder = {
                select: () => builder, eq: () => builder, in: () => builder, order: () => builder,
                or: (filter: string) => { db.visible(filter); return builder; },
                textSearch: (...args: unknown[]) => { db.search(...args); return builder; },
                limit: async () => ({ data: table === 'community_documents' ? db.documents : db.pages, error: null }),
            };
            return builder;
        },
    }),
}));

import { searchCommunityDocuments } from '@/lib/coco/communityDocuments';
import { anyTermQuery, foldText, rankPages, stem } from '@/lib/coco/documentSearch';

const filler = 'La administración velará por el buen estado de los bienes comunes del edificio. '.repeat(12);
const pages = [
    { documentId: 'd1', page: 1, text: `${filler} Los copropietarios contribuirán a los gastos comunes en iguales partes.` },
    { documentId: 'd1', page: 7, text: `${filler} ARTÍCULO 23: Los animales domésticos transitarán con correa y no podrán permanecer en los jardines. ${filler}` },
    { documentId: 'd1', page: 9, text: `${filler} Se prohíbe estacionar en las áreas verdes y jardines.` },
];

describe('búsqueda por tema', () => {
    it('encuentra "animales domésticos" cuando preguntan por el perro', () => {
        expect(rankPages(pages, '¿puedo tener un perro?')).toEqual([]);
        const [first] = rankPages(pages, '¿puedo tener un perro?', ['mascotas', 'animales domésticos']);
        expect(first.page).toBe(7);
        expect(first.excerpt).toContain('ARTÍCULO 23');
    });

    it('la página que reúne más términos va primero, no la primera que aparezca', () => {
        expect(rankPages(pages, 'animales en los jardines').map(page => page.page)).toEqual([7, 9]);
    });

    it('junta plurales, género y tildes', () => {
        expect(stem('perros')).toBe(stem('perra'));
        expect(stem('jardines')).toBe(stem('jardin'));
        expect(stem('veces')).toBe(stem('vez'));
        expect(foldText('Ángel Ñuñoa')).toHaveLength('Ángel Ñuñoa'.length);
    });

    it('con cualquiera de los términos basta, y nada de lo que escriben cambia la consulta', () => {
        expect(anyTermQuery('qué dice sobre "ruidos" -molestos', ['fiestas', 'horario de silencio'])).toBe('ruidos or molestos or fiestas or horario silencio');
        expect(anyTermQuery('construccion', ['niños'])).toBe('construcción or niños');
        expect(anyTermQuery('¿qué dice el reglamento?')).toBe('');
    });
});

describe('documentos que la persona puede ver', () => {
    beforeEach(() => { db.documents = []; db.pages = []; db.search.mockReset(); db.visible.mockReset(); });

    it('solo mira los publicados y los propios, y devuelve la página para citarla', async () => {
        db.documents = [{ id: 'd1', title: 'Reglamento', kind: 'reglamento', paginated: true }];
        db.pages = pages.map(page => ({ document_id: page.documentId, page_number: page.page, text: page.text }));
        const { hits } = await searchCommunityDocuments('c1', 'u1', 'perro', ['animales domésticos']);
        expect(db.visible).toHaveBeenCalledWith('visibility.eq.community,uploaded_by.eq.u1');
        expect(db.search.mock.calls[0][1]).toBe('perro or animales domésticos');
        expect(hits[0]).toMatchObject({ title: 'Reglamento', page: 7, paginated: true });
    });

    it('distingue "no lo menciona" de "no hay documentos"', async () => {
        expect(await searchCommunityDocuments('c1', 'u1', 'perro')).toEqual({ hits: [], searched: [] });
        db.documents = [{ id: 'd1', title: 'Reglamento', kind: 'reglamento' }];
        expect(await searchCommunityDocuments('c1', 'u1', 'perro')).toEqual({ hits: [], searched: ['Reglamento'] });
    });
});
