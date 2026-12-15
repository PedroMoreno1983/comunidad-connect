import {NextRequest} from 'next/server';
import {beforeEach, expect, it, vi} from 'vitest';
import {POST} from '@/app/api/supermarket/savings/route';

const state = vi.hoisted(() => ({role:'resident', owner:'resident-id', tables:[] as string[]}));
vi.mock('@/lib/server/agentIdentity',()=>({getAuthenticatedAgentProfile:async()=>state.role ? {id:'resident-id',role:state.role}:null}));
vi.mock('@/lib/security/rateLimit',()=>({enforceDistributedRateLimit:async()=>null}));
vi.mock('@/lib/supabase/supabaseAdmin',()=>({getSupabaseAdmin:()=>({
    from(table:string) {
        state.tables.push(table);
        const filters: Record<string,string> = {};
        const builder = {
            select:()=>builder,eq:(k:string,v:string)=>{filters[k]=v;return builder;},
            maybeSingle:async()=>({data: filters.user_id === state.owner && filters.id
                ? {id:filters.id,title:'Lista privada',body:'arroz, leche'} : null}),
        };
        return builder;
    },
})}));
vi.mock('@/lib/supermarket/catalog',()=>({
    fetchSupermarketStorePolicies:async()=>[{store:'Jumbo',deliveryFee:500}],
    comparePersistedSupermarkets:async(terms:string[])=>{
        const items = terms.map(term=>({name:term,store:'Jumbo',requestedTerm:term,brand:'Normal',lineTotal:1000,quantity:1}));
        return {comparisons:[{store:'Jumbo',items}],alternativesByTerm:Object.fromEntries(items.map(item=>[item.name,[{...item,brand:'Café',lineTotal:1200}]]))};
    },
}));
const id='da714719-1543-4b60-8ac6-8367d9889999';
const request = (listId=id)=>POST(new NextRequest('https://example.test/api/supermarket/savings',{method:'POST',body:JSON.stringify({listId,maxStores:2,brands:'cafe',userId:'other'})}));
beforeEach(()=>{state.role='resident';state.owner='resident-id';state.tables=[];});
it('comprueba sesión, rol y formato antes de leer listas', async()=>{
    state.role=''; expect((await request()).status).toBe(401);
    state.role='admin'; expect((await request()).status).toBe(403);
    state.role='resident'; expect((await request('bad')).status).toBe(400);
    expect(state.tables).toEqual([]);
});
it('no permite elegir el titular en el cuerpo',async()=>{
    state.owner='other'; expect((await request()).status).toBe(422);
});
it('prioriza la marca y suma despacho sin persistir ni exponer el título',async()=>{
    const response=await request();
    expect(response.status).toBe(200);
    const result=await response.json();
    expect(result.total).toBe(2900);
    expect(JSON.stringify(result)).not.toContain('Lista privada');
    expect(state.tables).toEqual(['supermarket_saved_lists']);
    expect(response.headers.get('cache-control')).toContain('no-store');
});
