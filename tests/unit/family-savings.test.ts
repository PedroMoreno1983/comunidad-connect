import {describe, expect, it} from 'vitest';
import {platformGuide} from '@/lib/coco/platformMap';
import {getCoCoNavigationForRole} from '@/lib/coco/navigation';
import {optimizeBasket} from '@/lib/supermarket/basketOptimizer';
import {balance, chileDate, defaults, loadFamily, priceChange, shoppingDraft, familyScope} from '@/lib/supermarket/family';
import {readStatement} from '@/lib/health/statement';

describe('Ahorro familiar', () => {
    it.each([
        ['quiero ahorrar en el súper','supermercado'],
        ['estoy pagando mucho por mi isapre','salud'],
        ['quiero ahorrar en salud','salud'],
        ['mi plan de salud','salud'],
        ['ahorro familiar','ahorro'],
    ])('%s', (query, section) => {
        const first = platformGuide(query,'resident').resultados[0];
        expect(first.ruta).toBe('/resident/' + section);
        expect(first.pasos.length).toBeGreaterThan(1);
    });
    it('pregunta antes de elegir una cartola', () => {
        const guide = platformGuide('quiero comparar mi cartola','resident');
        expect(guide.nota).toContain('Pregunta');
        expect(guide.resultados.map(r=>r.ruta)).toEqual(['/expenses','/resident/salud']);
        for (const role of ['concierge','admin']) expect(getCoCoNavigationForRole('/resident/ahorro',role)).toBeUndefined();
    });
    it('no da por cubierto el presupuesto si falta un producto', () => {
        const result = optimizeBasket([{term:'pan',options:[{store:'A',lineTotal:500}]},{term:'té',options:[]}],[],{budget:5000});
        expect(result.plan.status).toBe('partial');
        expect(result.savingsVsBestSingleStore).toBeNull();
        expect(result.budget).toBeNull();
    });
    it('lee valores rotulados y descarta ambigüedades y texto libre', () => {
        expect(readStatement('nombre ficticio\nPrecio mensual: 4,85 UF\nHospitalaria: 90%\nCobertura ambulatoria: 65,5%'))
          .toEqual({unit:'UF',price:'4,85',hospital:'90',ambulatory:'65,5'});
        expect(readStatement('Valor mensual: $134.500').price).toBe('134.500');
        expect(readStatement('Precio mensual: 5 UF\nPrecio mensual: 3 UF\nHospitalaria: 110%')).toMatchObject({price:'',hospital:''});
        expect(readStatement('Tope anual: 150 UF').price).toBe('');
    });
    it('separa perfiles y comunidades y propone un borrador sin montos', () => {
        expect(familyScope('a','c')).not.toBe(familyScope('b','c'));
        expect(familyScope('a','c')).not.toBe(familyScope('a','otra'));
        const draft = shoppingDraft({...defaults,brands:'Mi marca',threshold:7890});
        expect(draft).toContain('Mi marca');
        expect(draft).not.toContain('7890');
    });
    it('acepta los enlaces de compras repartidas sin agregar parámetros arbitrarios', () => {
        const link = '/resident/supermercado?list=da714719-1543-4b60-8ac6-8367d9889999&store=Jumbo&only=arroz%7Ccaf%C3%A9';
        expect(getCoCoNavigationForRole(link,'resident')).toBe(link);
        for (const extra of ['&next=x','?otra=1','%0A','%ZZ','&only=pan']) {
            expect(getCoCoNavigationForRole(link+extra,'resident')).toBeUndefined();
        }
    });
    it('respeta el mes chileno e incluye sobrecostos', () => {
        expect(chileDate(new Date('2026-12-01T01:00Z'))).toBe('2026-11-30');
        expect(balance([{day:'2026-12-05',reference:300,paid:500,id:'1'},{day:'2026-11-30',reference:2000,paid:1,id:'2'}],'2026-12')).toBe(-200);
        expect(loadFamily(null)).toBeNull();
        expect(()=>loadFamily(JSON.stringify({preferences:defaults,purchases:[{}]}))).toThrow();
    });
    it('solo avisa bajas con la misma lista y estrategia completas', () => {
        const q = {total:1250,delivery:0,estimated:false,baseline:null,savings:null,missing:[],exact:true,stores:[]};
        const previous = {timestamp:1,total:1700,version:'lista'};
        expect(priceChange(previous,'lista',q)).toBe(450);
        expect(priceChange(previous,'otra',q)).toBeNull();
        expect(priceChange(previous,'lista',{...q,missing:['té']})).toBeNull();
    });
});
