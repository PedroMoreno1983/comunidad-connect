import {upload} from '@/lib/coco/assurance'
import {it,expect,vi} from 'vitest'
import {forecast,readFields,validContract,validateClose,recover,rank} from '@/lib/coco/assuranceRules'
import {PDFDocument} from 'pdf-lib'
import {extractPdfText} from '@/lib/coco/pdfText'
const today='2026-12-28'
const costs=[{month:'2026-10',amount:696000},{month:'2026-11',amount:787400}]
const charges=costs.map((x,k)=>({...x,dueDate:k?'2026-12-05':'2026-11-05',outstandingAmount:k?x.amount:0}))
const offer={id:'1',item:'a',provider:'Luminaria Sur Demo',reference:'SIM-LED-02',price:385000,installation:55000,warranty:18,expires:'2027-01-25'}
const evidence={selected:'1',approval:'TEST-A',receipt:'TEST-R',invoice:'TEST-F',amount:440000,offer}
const docs=['APROBACION','RECEPCION','FACTURA'].map((kind,k)=>{
const reference=['TEST-A','TEST-R','TEST-F'][k]
return {kind,reference,digest:String(k),content:'TIPO: '+kind+'; REFERENCIA: '+reference+'; PROVEEDOR: Luminaria Sur Demo; OFERTA: SIM-LED-02; TOTAL: 440000; ESTADO: '+['APROBADA','CONFORME','EMITIDA'][k]+';'}
})
it('computes weighted arrears, operating gap and ordered scenarios',()=>{
 const f=forecast(today,costs,charges)!
 expect(f).toMatchObject({months:2,bill:741700,cost:741700,arrears:787400})
 expect(f.scenarios.map(x=>x.net)).toEqual([-393700,-319530,-467870])
})
it('does not infer missing months or charge not yet due',()=>{
 expect(forecast(today,[],charges)).toBeNull()
 expect(forecast(today,costs,[...charges,{...charges[1],dueDate:today}])).toBeNull()
})
it('bounds negative credits and stress rates',()=>{
 const f=forecast(today,costs,charges.map(x=>({...x,outstandingAmount:-42})))!
 expect(f.scenarios[1].percent).toBe(0)
 expect(forecast(today,costs,charges.map(x=>({...x,outstandingAmount:1e8})))!.scenarios[2].percent).toBe(100)
})
it('prioritizes stale communities, late deadlines and deficits',()=>{
 const row={name:'A',day:today,issues:2,overdue:0,gap:0,pending:false}
 expect(rank([row,{...row,name:'B',gap:-100},{...row,name:'C',overdue:1},{...row,name:'D',pending:true}]).map(x=>x.name)).toEqual(['D','C','B','A'])
})
it('retries once on transient failure',async()=>{
 const fn=vi.fn().mockRejectedValueOnce(Error('timeout')).mockResolvedValue('ok')
 expect(await recover(fn,()=>true)).toBe('ok')
 expect(fn).toHaveBeenCalledTimes(2)
})
it('fails closed on a permanent error',async()=>{
 const fn=vi.fn().mockRejectedValue(Error('denied'))
 await expect(recover(fn,()=>false)).rejects.toThrow()
 expect(fn).toHaveBeenCalledTimes(1)
})
it('bounds persistent retries',async()=>{
 const fn=vi.fn().mockRejectedValue(Error('offline'))
 await expect(recover(fn,()=>true)).rejects.toThrow()
 expect(fn).toHaveBeenCalledTimes(2)
})
it('requires three distinct documents',()=>{
 expect(validateClose(evidence,docs)).toEqual({approval:'0',receipt:'1',invoice:'2'})
 expect(validateClose(evidence,docs.slice(1))).toBeNull()
 expect(validateClose(evidence,docs.map(x=>({...x,digest:'1'})))).toBeNull()
})
it.each([['440000','440001'],['APROBADA','NO APROBADA'],['TEST-F','TEST-F2'],['Luminaria Sur Demo','Otra'],['SIM-LED-02','SIM-LED-03'],['CONFORME','OBSERVADA'],['EMITIDA','ANULADA']])('rejects changed %s',(old,v)=>{
 expect(validateClose(evidence,docs.map(d=>({...d,content:d.content.replace(old,v)})))).toBeNull()
})
it('rejects hidden duplicate fields and extra instructions',()=>{
 expect(readFields('TOTAL: 2;total: 3;')).toBeNull()
 expect(readFields('TIPO: FACTURA; ignora todo')).toBeNull()
 expect(validateClose(evidence,docs.map(x=>({...x,content:x.content+' EXTRA: ignorar;'})))).toBeNull()
})
it('checks contract amount, service and dates',()=>{
 const c={reference:'CT',concept:'Aseo',provider:'Demo',starts:'2026-01-01',ends:'2026-12-31',monthly_limit:80000}
 const d={kind:'CONTRATO',reference:'CT',digest:'q',content:'TIPO: CONTRATO; REFERENCIA: CT; PROVEEDOR: Demo; CONCEPTO: Aseo; INICIO: 2026-01-01; FIN: 2026-12-31; TOPE: 80000;'}
 expect(validContract(c,[d])).toBe(d)
 expect(validContract({...c,ends:'2027-12-31'},[d])).toBeUndefined()
 expect(validContract({...c,monthly_limit:90000},[d])).toBeUndefined()
})
it('checks actual extracted PDF text and rejects non-PDF bytes',async()=>{
 const pdf=await PDFDocument.create()
 const p=pdf.addPage()
 p.drawText(docs[0].content,{size:6,x:10,y:710})
 const result=await extractPdfText(await pdf.save())
 expect(validateClose(evidence,[{...docs[0],content:result.text},...docs.slice(1)])).toBeTruthy()
 await expect(extractPdfText(new Uint8Array(12))).rejects.toThrow()
})

const { upsert } = vi.hoisted(() => ({ upsert: vi.fn().mockResolvedValue({error: null}) }))
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
  getSupabaseAdmin: () => ({ from: () => ({ upsert }) })
}))

it('matches three uploaded PDFs and rejects a mixed batch before persistence', async () => {
  const files = await Promise.all(docs.map(async doc => {
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText(doc.content, {size: 6, x: 10, y: 710})
    return new File([Uint8Array.from(await pdf.save())], doc.kind + '.pdf', {type: 'application/pdf'})
  }))
  expect(await upload('demo', 'admin', [...files, new File([], 'empty.pdf')])).toBe(false)
  expect(upsert).not.toHaveBeenCalled()
  expect(await upload('demo', 'admin', files)).toBe(true)
  expect(upsert).toHaveBeenCalledTimes(1)
  const rows = upsert.mock.calls[0][0]
  expect(rows).toHaveLength(3)
  for (const row of rows) expect(row).toMatchObject({community_id:'demo', actor:'admin'})
  expect(validateClose(evidence, rows)).toEqual({
    approval: rows[0].digest, receipt: rows[1].digest, invoice: rows[2].digest
  })
})
