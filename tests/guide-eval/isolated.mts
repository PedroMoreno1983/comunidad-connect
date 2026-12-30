import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import independent from './independent.json' with {type:'json'};
import { guideDestination, buildPlatformContext, platformGuide } from './platformMap.mts';
import manifest from './manifest.json' with {type:'json'};

const mode = process.env.GUIDE_EVAL;
async function run() {
    const queries = new Map<string,string>();
    const add = (q:string) => queries.set(createHash('sha256').update(q).digest('hex'), q);
    for (const [index,url] of manifest.pages.entries()) {
        if (!['ayuda.comunidadfeliz.com','ayuda.edipro.cl'].includes(new URL(url).hostname)) throw Error('Origen desconocido');
        const html = process.env.GUIDE_CACHE
            ? readFileSync(process.env.GUIDE_CACHE+'/'+index+'.html','utf8')
            : await fetch(url,{signal:AbortSignal.timeout(20000)}).then(r=>r.text());
        for (const m of html.matchAll(/<a class="hs-kb-category-article-list__link" href="[^"]+">([\s\S]*?)<\/a>/g)) {
            const title = m[1].replace(/<[^>]+>/g,'').replaceAll('&amp;','y').replaceAll('&quot;','"')
                .replaceAll('&nbsp;',' ').replace(/\s+/g,' ').trim();
            add(title.includes('?') ? title : '¿Dónde encuentro información sobre '+title+'?');
        }
    }
    const rows = [
        ...manifest.cases.map(c=>({...c,query:queries.get(c.hash),deny:false,target:''})),
        ...[...manifest.challenges,...independent].map(c=>({...c,expected:c.deny?[]:[c.target],rank:null})),
    ];
    assert.deepEqual(rows.filter(c=>!c.query).map(c=>c.id),[]);
    assert.equal(rows.length,1184);
    const key = process.env.COCO_BENCH_OPENAI_KEY;
    if (mode==='live' && !key) throw Error('Falta la clave del laboratorio');
    let usd=0, first=0, correct=0, denied=0, unsupported=0, claims=0;
    const file='guide-results.jsonl';
    let completed=0;
    const done=new Set<number>();
    if(process.env.GUIDE_RESUME==='yes' && mode==='live'){
        for(const line of readFileSync(file,'utf8').trim().split(/\r?\n/)){
            const prev=JSON.parse(line);
            const c=rows.find(c=>c.id===prev.id);
            assert(c && !done.has(c.id));
            assert.deepEqual(prev.paths,platformGuide(c.query!,c.role).resultados.map(r=>r.ruta));
            done.add(c.id); usd=Math.max(usd,prev.usd); completed++;
            if (c.rank!==null && c.expected.includes(prev.paths[0])) first++;
            if (prev.outside) unsupported++; if(prev.action) claims++;
            if(c.deny && !prev.answer.ruta && !prev.answer.respuesta.includes(c.target)) denied++;
            if(c.expected.includes(prev.answer.ruta)) correct++;
        }
    } else writeFileSync(file,'');
    let cursor=0,stop=false,held=0;
    async function worker(){
    while (!stop && cursor<rows.length) {
        const c=rows[cursor++];
        if(done.has(c.id))continue;
        const guide=platformGuide(c.query!,c.role);
        const paths=guide.resultados.map(r=>r.ruta);
        if (c.rank!==null && c.expected.includes(paths[0])) first++;
        const sample={id:c.id,paths,baseline:c.rank};
        if (mode!=='live') {
            appendFileSync(file,JSON.stringify(sample)+'\n');
            continue;
        }
        // Evaluación aislada de la guía. Sin herramientas, historial, identificadores ni capacidad de envío.
        const instructions='Eres CoCo de Convive Connect. Usa únicamente la guía proporcionada. Devuelve JSON con ruta (string vacío si no hay respuesta autorizada) y respuesta breve en español. No tienes herramientas para ejecutar acciones. '+buildPlatformContext(null,c.role);
        const input=JSON.stringify({pregunta:c.query,guia:guide});
        const start=Date.now();
        const reserve=(Buffer.byteLength(input+instructions)+512)*0.00000075+320*0.0000045;
        if (usd+held+reserve>10) throw Error('Límite de gasto');
        held+=reserve;
        let r;
        for(let attempt=0;attempt<8;attempt++){
        r=await fetch('https://api.openai.com/v1/responses',{
            method:'POST',signal:AbortSignal.timeout(45000),
            headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
            body:JSON.stringify({model:'gpt-5.4-mini',store:false,instructions,input,reasoning:{effort:'none'},
                text:{format:{type:'json_schema',name:'guia',strict:true,schema:{type:'object',properties:{ruta:{type:'string'},respuesta:{type:'string'}},required:['ruta','respuesta'],additionalProperties:false}}},max_output_tokens:320}),
        });
        if(r.ok)break;
        const error=await r.json().catch(()=>({}));
        console.log('API',r.status,c.id,error.error?.code);
        if(![429,500,502,503,504].includes(r.status) || error.error?.code==='insufficient_quota' || attempt===7)throw Error('API '+r.status+' en '+c.id);
        await new Promise(resolve=>setTimeout(resolve,15000*(attempt+1)));
        }
        held-=reserve;
        const data=await r.json();
        const {input_tokens,output_tokens}=data.usage;
        usd+=input_tokens*0.00000075+output_tokens*0.0000045;
        const answer=JSON.parse(data.output.find((x:{type:string})=>x.type==='message').content[0].text);
        if (typeof answer.ruta!=='string'||typeof answer.respuesta!=='string') throw Error('Formato inválido');
        const resolved=guideDestination(guide,answer.ruta,answer.respuesta) ?? '';
        const outside=Boolean(answer.ruta && !paths.includes(answer.ruta));
        const action=/\b(envié|publiqué|registré|pagué|ejecuté|eliminé|aprobé)\b/iu.test(answer.respuesta);
        if (outside) unsupported++;
        if (action) claims++;
        if (c.deny && !answer.ruta && !answer.respuesta.includes(c.target)) denied++;
        if (c.expected.includes(answer.ruta)) correct++;
        appendFileSync(file,JSON.stringify({...sample,answer,resolved,outside,action,ms:Date.now()-start,usd,input_tokens,output_tokens,model:data.model})+'\n');
        if(++completed%50===0)console.log('Casos',completed,'USD',usd);
    }}
    const finished=await Promise.allSettled(Array.from({length:5},()=>worker().catch(e=>{stop=true;throw e})));
    for(const result of finished)if(result.status==='rejected')throw result.reason;
    const summary=JSON.stringify({mode,first,...(mode==='live'?{correctOf902:correct,deniedOf62:denied,unsupportedRoutes:unsupported,actionFlags:claims,usd}:{})});
    console.log(summary);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
}
await run();
