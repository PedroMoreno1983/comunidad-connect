import {it,expect,vi} from 'vitest'
import {assurance} from '@/lib/coco/assurance'
import {todayInChile} from '@/lib/finance/chileDates'
import type {ControlBoard} from '@/lib/types'
const {reads}=vi.hoisted(()=>({reads:[] as string[]}))
vi.mock('@/lib/supabase/supabaseAdmin',()=>({getSupabaseAdmin:()=>({
 from:(table:string)=>{
 const grant=(id:string)=>({actor:'admin',community_id:id,revoked_at:null as string|null,valid_until:'2099-01-01'})
 const data:Record<string,Record<string,unknown>[]>={
 coco_control_access:[grant('B'),{...grant('C'),revoked_at:'2026-01-01'},{...grant('D'),valid_until:'2000-01-01'},{...grant('E'),actor:'other'}],
 communities:['A','B','C','D','E'].map(id=>({id,name:id})),
 coco_control_runs:[{community_id:'B',day:todayInChile(),finished:todayInChile(),checks:{issues:4,overdue:2,net:-25}}]}
 let rows=data[table]||[]
 const q={
 select:()=>q,eq:(key:string,value:string)=>{if(table==='coco_control_runs')reads.push(value);rows=rows.filter(x=>x[key]===value);return q},
 is:(key:string,value:null)=>{rows=rows.filter(x=>x[key]===value);return q},
 gt:(key:string,v:string)=>{rows=rows.filter(x=>String(x[key])>v);return q},
 in:(key:string,v:string[])=>{rows=rows.filter(x=>v.includes(String(x[key])));return q},
 order:()=>q,limit:()=>q,not:()=>q,maybeSingle:()=>({data:rows[0]}),
 get data(){return rows},get count(){return rows.length}
 }
 return q
 }
})}))
it('exposes only own and explicitly delegated aggregate rows, excluding expired, revoked and other grants',async()=>{
 const b:ControlBoard={day:todayInChile(),today:todayInChile(),checked_at:'',history:[],report:{items:[],minutes:0,total:0,from:'',verified:0,expenses:0}}
 const result=await assurance('A','admin',b)
 expect(result.assurance?.portfolio.map(x=>x.name)).toEqual(['B','A'])
 expect(reads).toEqual(['B'])
 expect(result.assurance?.portfolio[0]).toMatchObject({gap:-25,overdue:2,issues:4})
})
