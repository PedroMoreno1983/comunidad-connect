import {it,expect,vi} from 'vitest'
import {audit,due,commitments} from '@/lib/coco/controlRules'
import {GET,POST} from '@/app/api/agent-center/control/route'
import {GET as daily} from '@/app/api/agent-center/control/daily/route'
const {profile,enabled,scan}=vi.hoisted(()=>({profile:vi.fn(),enabled:vi.fn(),scan:vi.fn()}))
vi.mock('@/lib/server/agentIdentity',()=>({getAuthenticatedAgentProfile:profile}))
vi.mock('@/lib/coco/control',()=>({enabled,scan,board:async()=>null}))
vi.mock('@/lib/coco/supervision',()=>({daily:scan,runReview:(c:string)=>scan(c)}))
vi.mock('@/lib/supabase/supabaseAdmin',()=>({getSupabaseAdmin:()=>({from:()=>({select:async()=>({data:[{community_id:'demo'}]})})})}))
const url='https://example.org/api/agent-center/control'
it('rejects residents and ignores client community',async()=>{
 profile.mockResolvedValue({role:'resident',community_id:'demo'})
 expect((await GET(new Request(url))).status).toBe(403)
 expect(enabled).not.toHaveBeenCalled()
 profile.mockResolvedValue({role:'admin',community_id:'demo'})
 enabled.mockResolvedValue(true)
 const run=(origin:string)=>POST(new Request(url,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({action:'scan',community_id:'other'})}))
 expect((await run('https://other.org')).status).toBe(403)
 expect((await run('https://example.org')).status).toBe(200)
 expect(scan).toHaveBeenCalledWith('demo')
 enabled.mockResolvedValue(false)
 expect((await run('https://example.org')).status).toBe(204)
 expect(scan).toHaveBeenCalledTimes(1)
})
it('runs daily only with scheduler authorization',async()=>{
 vi.stubEnv('CRON_SECRET','test-key')
 scan.mockClear()
 expect((await daily(new Request(url))).status).toBe(401)
 expect((await daily(new Request(url,{headers:{Authorization:'Bearer test-key'}}))).status).toBe(200)
 expect(scan).toHaveBeenCalledTimes(1)
 vi.unstubAllEnvs()
})
it('keeps drafts advisory and interprets exclusive deadlines',()=>{
 const items=commitments('acta','Acuerdos simulados\n1. Solicitar cotizaciones antes del 15 de enero de 2027.\n2. Revisar en comité. No se aprobó gasto.',false)
 expect(items).toHaveLength(2)
 expect(items[0].deadline).toBe('2027-01-14')
 expect(items[0].title).toContain('Borrador')
 expect(due('31 de febrero de 2027')).toBeNull()
 expect(items[1].deadline).toBeNull()
})
it('separates amount, duplicate, monthly trend and missing support',()=>{
 const a={id:'1',month:'2026-10',label:'Luz',provider:'Test',amount:100,document_url:'doc',document_sha256:null,pdf:{folio:'1',amount:100}}
 const b={...a,id:'2',month:'2026-11',amount:120}
 expect(audit([a,b])).toHaveLength(3)
 expect(audit([a,{...b,provider:'Other',amount:100}])).toHaveLength(0)
 expect(audit([{...a,document_url:null,pdf:null}])[0].title).toContain('Sin respaldo')
 expect(audit([a,{...b,month:'2027-01',pdf:{folio:'2',amount:120}}])).toHaveLength(0)
})
