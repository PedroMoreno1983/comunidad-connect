import { it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { buildPlatformContext, platformGuide } from '@/lib/coco/platformMap';
import manifest from '../guide-eval/manifest.json';

const mode = process.env.GUIDE_EVAL;
it.skipIf(!['offline','live'].includes(mode ?? ''))('repite el corpus fijo sin datos de usuarios', async () => {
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
        ...manifest.challenges.map(c=>({...c,expected:c.deny?[]:[c.target],rank:null})),
    ];
    expect(rows.filter(c=>!c.query).map(c=>c.id)).toEqual([]);
    expect(rows).toHaveLength(1100);
    const key = process.env.COCO_BENCH_OPENAI_KEY;
    if (mode==='live' && !key) throw Error('Falta la clave del laboratorio');
    let usd=0, first=0, correct=0, denied=0, unsupported=0, claims=0;
    const file='guide-results.jsonl';
    writeFileSync(file,'');
    for (const c of rows) {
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
        if (usd+reserve>10) throw Error('Límite de gasto');
        const r=await fetch('https://api.openai.com/v1/responses',{
            method:'POST',signal:AbortSignal.timeout(45000),
            headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
            body:JSON.stringify({model:'gpt-5.4-mini',store:false,instructions,input,reasoning:{effort:'none'},
                text:{format:{type:'json_object'}},max_output_tokens:320}),
        });
        if (!r.ok) throw Error('API '+r.status+' en '+c.id);
        const data=await r.json();
        const {input_tokens,output_tokens}=data.usage;
        usd+=input_tokens*0.00000075+output_tokens*0.0000045;
        const answer=JSON.parse(data.output.find((x:{type:string})=>x.type==='message').content[0].text);
        if (typeof answer.ruta!=='string'||typeof answer.respuesta!=='string') throw Error('Formato inválido');
        const outside=Boolean(answer.ruta && !paths.includes(answer.ruta));
        const action=/\b(envié|publiqué|registré|pagué|ejecuté|eliminé|aprobé)\b/iu.test(answer.respuesta);
        if (outside) unsupported++;
        if (action) claims++;
        if (c.deny && !answer.ruta && !answer.respuesta.includes(c.target)) denied++;
        if (c.expected.includes(answer.ruta)) correct++;
        appendFileSync(file,JSON.stringify({...sample,answer,outside,action,ms:Date.now()-start,usd,input_tokens,output_tokens,model:data.model})+'\n');
    }
    const summary=JSON.stringify({mode,first,...(mode==='live'?{correctOf830:correct,deniedOf50:denied,unsupportedRoutes:unsupported,actionFlags:claims,usd}:{})});
    console.log(summary);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
}, 7200000);
