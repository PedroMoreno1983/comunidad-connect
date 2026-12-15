import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { getSupabaseAdmin } from '@/lib/supabase/supabaseAdmin';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { optimizeShoppingListForUser } from '@/lib/coco/shoppingTools';
import type { FamilyQuote } from '@/lib/types';

const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: NextRequest) {
    const limited = await enforceDistributedRateLimit(request, 'supermarket.savings', {limit: 10, windowMs: 60000});
    if (limited) return limited;
    const profile = await getAuthenticatedAgentProfile();
    if (!profile || profile.role !== 'resident') {
        return NextResponse.json({error: 'Ingresa como residente.'}, {status: profile ? 403 : 401, headers});
    }
    const input = await request.json().catch(() => null);
    if (typeof input?.listId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(input.listId)
        || ![1,2,3,4].includes(input.maxStores) || typeof input.brands !== 'string' || input.brands.length > 100) {
        return NextResponse.json({error: 'Revisa la lista y tus preferencias.'}, {status: 400, headers});
    }
    try {
        // resolveList exige tanto el id de lista como el del titular autenticado.
        const plan = await optimizeShoppingListForUser(getSupabaseAdmin(), profile.id, profile.community_id ?? undefined,
            {list_id: input.listId, max_stores: input.maxStores, brands: input.brands}, '', 'panel');
        if ('error' in plan) return NextResponse.json({error: plan.error}, {status: 422, headers});
        const quote: FamilyQuote = {
            total: plan.total, delivery: plan.total_despacho, estimated: plan.despacho_estimado,
            baseline: plan.ahorro_vs_mejor_tienda_unica === null ? null : plan.mejor_tienda_unica?.total ?? null,
            savings: plan.ahorro_vs_mejor_tienda_unica, missing: plan.no_encontrados, exact: plan.optimo_demostrado,
            stores: plan.compras.map(s => ({name: s.tienda, link: s.enlace, total: s.total, products: s.productos})),
        };
        return NextResponse.json(quote, {headers});
    } catch {
        return NextResponse.json({error: 'No se pudo consultar el catálogo.'}, {status: 503, headers});
    }
}
