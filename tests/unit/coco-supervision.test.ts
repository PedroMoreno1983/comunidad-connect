import {expect,it,vi} from 'vitest'
import {inspectSources,classify,proof,comparable,monitor} from '@/lib/coco/supervisionRules'
import {item} from '@/lib/coco/controlRules'
import {interpret} from '@/lib/coco/supervision'
const today='2026-12-28'
const a=item('agreement','acta','Borrador','Solicitar tres cotizaciones')
const o={id:'1',item:a.id,provider:'A',reference:'A1',price:100,installation:20,warranty:12,expires:today}
const options=[o,{...o,id:'2',provider:'B',installation:10},{...o,id:'3',provider:'C',price:80,expires:'2026-12-20'}]
const txn={id:'a',status:'matched',txn_date:today,matched_payment_id:'p',amount:100}
const p={id:'p',amount:100}
it('excludes expired and superseded offers and compares installed total',()=>{
 expect(comparable([...options,{...o,provider:' a ',id:'4'}],a.id,today).map(x=>x.id)).toEqual(['2','4'])
})
it('requires complete evidence, matching amount and quorum',()=>{
 const x={selected:'1',approval:'acta1',receipt:'acta2',invoice:'folio1',amount:'120'}
 expect(proof(x,[o],1)?.amount).toBe(120)
 expect(proof({...x,amount:'100'},[o],1)).toBeNull()
 expect(proof({...x,invoice:''},[o],1)).toBeNull()
 expect(proof(x,[o],2)).toBeNull()
})
it('cross checks bank and payments including mismatches and repeated links',()=>{
 expect(inspectSources(today,[],[],[txn],[p]).matched).toBe(1)
 expect(inspectSources(today,[],[],[txn,{...txn,id:'b'}],[p]).issues).toHaveLength(2)
 expect(inspectSources(today,[],[],[txn],[]).issues).toHaveLength(1)
 expect(inspectSources(today,[],[],[txn],[{...p,amount:99}]).matched).toBe(0)
})
it('uses aggregate monthly limits, including expiration',()=>{
 const row={label:'Aseo',provider:'ABC',amount:60,month:'2026-11',pdf:null}
 const r=inspectSources(today,[{reference:'CT',provider:'abc',concept:'aseo',starts:'2026-10-01',ends:'2027-01-11',monthly_limit:100}],[row,row],[],[])
 expect(r.issues).toHaveLength(2)
 expect(r.suppliers[0].total).toBe(120)
})
it('flags overdue actions and filters closed ones',()=>{
 const b={today,day:today,checked_at:today,offers:options,report:{items:[a],expenses:0,minutes:1,verified:0,total:0,from:today,extra:{insights:{[a.id]:classify(a.detail)},suppliers:[],matched:0,bank:0,contracts:0,sample:0,semantic:false}},history:[{state:'active' as const,item:a.id,deadline:'2026-12-27',revision:1,source:a,note:'test',created_at:today,actor:'a'}]}
 expect(monitor(b)).toMatchObject({overdue:1,ready:0,expired:1})
 expect(monitor({...b,history:[{...b.history[0],state:'closed'}]}).overdue).toBe(0)
})
it('keeps deterministic fallback when AI is unavailable',async()=>{
 vi.stubEnv('OPENAI_API_KEY','')
 try{expect((await interpret([a],[])).insights[a.id].count).toBe(3)}finally{vi.unstubAllEnvs()}
 expect(classify('Se descarta solicitar tres cotizaciones').count).toBe(0)
})
