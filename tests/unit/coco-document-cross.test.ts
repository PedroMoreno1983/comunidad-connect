import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { answerAdminQuery } from '@/lib/coco/adminRead';

const { tables, files, reads } = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    files: new Map<string, Blob>(),
    reads: [] as string[],
}));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({
        storage: { from(bucket: string) {
            if (bucket !== 'finance-documents') throw Error();
            return { download(path: string) { reads.push(path); return { data: files.get(path) }; } };
        } },
        from(table: string) {
            let rows = tables[table];
            let scoped = false;
            return {
                select() { return this; }, order() { return this; }, limit() { return this; }, not() { return this; },
                eq(key: string, val: string) {
                    scoped = key === 'community_id' && val === 'demo';
                    rows = rows.filter(r => r[key] === val);
                    return this;
                },
                in(key: string, list: string[]) { rows = rows.filter(r => list.includes(String(r[key]))); return this; },
                then(resolve: (v: unknown) => void) { resolve({ data: rows, count: rows.length, error: !scoped }); },
            };
        },
    }),
}));
const ask = (s = 'Cruza facturas con las actas de diciembre de 2026') => answerAdminQuery('demo', s);
const bill = { community_id: 'demo', month: '2026-10', label: 'Aseo', provider: 'Prueba',
    notes: '2026-10-01 · AC-123', amount: 35000, document_url: 'demo/invoice.pdf' };
beforeEach(async () => {
    reads.length = 0;
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Factura AC-123 Total en pesos chilenos $35.000');
    files.set('demo/invoice.pdf', new Blob([new Uint8Array(await doc.save())]));
    tables.community_expenses = [{ ...bill }, { ...bill, community_id: 'otra', provider: 'Oculto' }];
    tables.assemblies = [{ community_id: 'demo', id: 'a', scheduled_at: '2026-12-20T01:00:00Z' }];
    tables.assembly_minutes = [{ community_id: 'demo', assembly_id: 'a', status: 'draft', content: '1. Revisar factura AC-123. Sin contratar.' },
        { community_id: 'otra', assembly_id: 'a', content: '1. Oculto' }];
});
describe('Cruce privado de facturas y actas', () => {
    it('lee PDF real, coteja total y separa períodos y comunidades', async () => {
        const result = await ask('Cruza las facturas de octubre con las actas de diciembre de 2026 sin enviar mensajes');
        expect(result).toContain('AC-123');
        expect(result).toContain('total coincidente');
        expect(result).toContain('citado en 2026-12-19');
        expect(result).toContain('borrador sin firma');
        expect(result).not.toContain('Oculto');
        expect(reads).toEqual(['demo/invoice.pdf']);
    });
    it('no confunde una coincidencia parcial con un folio citado', async () => {
        tables.assembly_minutes[0].content = 'AC-1234 Aseo $35.000';
        expect(await ask()).toContain('sin cita explícita');
    });
    it('no descarga archivos ajenos ni inventa una cita', async () => {
        tables.community_expenses[0].document_url = 'otra/invoice.pdf';
        expect(await ask()).toContain('inaccesibles: 1');
        expect(reads).toHaveLength(0);
    });
    it('descarta un documento alterado o no disponible', async () => {
        tables.community_expenses[0].document_sha256 = '0'.repeat(64);
        expect(await ask()).toContain('inaccesibles: 1');
        files.clear();
        expect(await ask()).toContain('inaccesibles: 1');
    });
    it('excluye la diferencia de la suma', async () => {
        tables.community_expenses[0].amount = 39000;
        const result = await ask();
        expect(result).toContain('diferencia con PDF de $35.000');
        expect(result).toContain('0 por **$0**');
    });
    it('advierte sobre duplicados', async () => {
        tables.community_expenses.push({ ...bill, provider: 'Otro' });
        expect(await ask()).toContain('folio repetido');
    });
    it('omite los extractos y datos de detalle para totales', async () => {
        const result = await ask('Cruza las facturas con las actas. Solo totales');
        expect(result).toContain('$35.000');
        expect(result).not.toContain('AC-123');
    });
    it('no atribuye un acta de otro día ni incluye cargos de otro mes', async () => {
        expect(await ask('Cruza facturas con el acta del 5 de diciembre de 2026')).toContain('sin actas para comparar');
        expect(await ask('Cruza las actas de diciembre con las facturas de noviembre de 2026')).toContain('en PDF: 0');
    });
    it('respeta las consultas sobre el PDF adjunto y la creación de documentos', async () => {
        expect(await ask('Crea un acta con facturas')).toBeNull();
        expect(await ask('Cruza facturas y actas del PDF adjunto')).toBeNull();
        expect(reads).toHaveLength(0);
    });
});
