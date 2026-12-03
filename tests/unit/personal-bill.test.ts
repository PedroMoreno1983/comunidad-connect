import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { NextRequest } from 'next/server';
import { enforceAiBudget, recordAiUsage } from '@/lib/ai/budget';
import { hasBillData, parsePersonalBill, pdfUsesTextPath, visionToPersonalBill } from '@/lib/utilities/personalBill';
import { classifyBillFile, sniffBillBytes } from '@/lib/utilities/personalBillRead';

vi.mock('@/lib/server/agentIdentity', () => ({
    getAuthenticatedAgentProfile: vi.fn().mockResolvedValue({ id: 'perfil-pruebas', role: 'resident', community_id: null }),
}));
vi.mock('@/lib/security/rateLimit', () => ({
    enforceDistributedRateLimit: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/ai/budget', () => ({
    enforceAiBudget: vi.fn().mockResolvedValue(undefined),
    recordAiUsage: vi.fn().mockResolvedValue(undefined),
    estimateTokensFromText: (text: string) => Math.max(1, Math.ceil(text.length / 4)),
    estimateAiCostCents: () => 1,
    isAiBudgetExceededError: (error: unknown) => error instanceof Error && error.name === 'AiBudgetExceededError',
}));

import { POST } from '@/app/api/resident/utility-accounts/read-bill/route';

const empty = { customerNumber: null, dueDate: null, amount: null, provider: null, company: null, servicePeriod: null, source: 'text' as const };

describe('boletas personales', () => {
    it('lee un PDF de texto y no llama a la visión', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no debería llamar a la red'));
        const pdf = await PDFDocument.create();
        const font = await pdf.embedFont(StandardFonts.Helvetica);
        const page = pdf.addPage();
        page.drawText('Enel Distribucion', { font, y: 740 });
        page.drawText('N de cliente: 112233-4', { font, y: 700 });
        page.drawText('Total a pagar: $35.900', { font, y: 660 });
        page.drawText('Pagar hasta el 30 de noviembre de 2026', { font, y: 620 });
        page.drawText('Periodo de facturacion: octubre 2026', { font, y: 580 });
        const body = new FormData();
        body.set('file', new Blob([Uint8Array.from(await pdf.save())], { type: 'application/pdf' }), 'boleta-prueba.pdf');

        const result = await POST(new NextRequest('http://localhost/api/resident/utility-accounts/read-bill', { method: 'POST', body }));
        expect(result.status).toBe(200);
        expect(result.headers.get('cache-control')).toContain('no-store');
        expect(await result.json()).toEqual({
            customerNumber: '112233-4', dueDate: '2026-11-30', amount: 35900,
            provider: 'enel', company: 'Enel', servicePeriod: '2026-10', source: 'text',
        });
        expect(fetchSpy).not.toHaveBeenCalled();
        fetchSpy.mockRestore();
    });

    it('una foto se lee con Gemini y un archivo que no es boleta se rechaza', async () => {
        process.env.GEMINI_API_KEY = 'clave-de-prueba';
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({
                customerNumber: '998877-K', company: 'Aguas Andinas S.A.', amount: 12345, dueDate: '2026-12-05', servicePeriod: '2026-11',
            }) }] } }],
            usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 30 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        const body = new FormData();
        body.set('file', new Blob([png], { type: 'image/png' }), 'boleta.png');
        const unapproved = new FormData();
        unapproved.set('file', body.get('file')!);
        const denied = await POST(new NextRequest('http://localhost/api/resident/utility-accounts/read-bill', { method: 'POST', body: unapproved }));
        expect(denied.status).toBe(422);
        expect(await denied.json()).toMatchObject({ code: 'vision_permission_required' });
        expect(denied.headers.get('cache-control')).toContain('no-store');
        expect(fetchSpy).not.toHaveBeenCalled();
        body.set('allowVision', 'true');
        const result = await POST(new NextRequest('http://localhost/api/resident/utility-accounts/read-bill', { method: 'POST', body }));
        expect(result.status).toBe(200);
        expect(await result.json()).toMatchObject({
            customerNumber: '998877-K', amount: 12345, dueDate: '2026-12-05', servicePeriod: '2026-11', provider: 'aguas-andinas', source: 'vision',
        });
        expect(fetchSpy).toHaveBeenCalledOnce();
        const sent = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
        expect(sent.contents[0].parts[1].inlineData.mimeType).toBe('image/jpeg');
        expect(vi.mocked(recordAiUsage).mock.calls.at(-1)?.[0]?.metadata).toEqual({ mime: 'image/jpeg' });

        const rejected = new FormData();
        rejected.set('file', new Blob([Uint8Array.from([1, 2, 3])], { type: 'image/gif' }), 'no.gif');
        const bad = await POST(new NextRequest('http://localhost/api/resident/utility-accounts/read-bill', { method: 'POST', body: rejected }));
        expect(bad.status).toBe(400);
        fetchSpy.mockRestore();
        delete process.env.GEMINI_API_KEY;
    });

    it('un PDF sin texto se manda a visión', async () => {
        process.env.GEMINI_API_KEY = 'clave-de-prueba';
        const pdf = await PDFDocument.create();
        pdf.addPage();
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"customerNumber":"555","company":"Metrogas","amount":8900,"dueDate":"2026-12-08","servicePeriod":"2026-11"}' }] } }],
        }), { status: 200 }));
        const body = new FormData();
        body.set('file', new Blob([Uint8Array.from(await pdf.save())], { type: 'application/pdf' }), 'escaneo.pdf');
        const unapproved = new FormData();
        unapproved.set('file', body.get('file')!);
        const denied = await POST(new NextRequest('http://localhost/api/resident/utility-accounts/read-bill', { method: 'POST', body: unapproved }));
        expect(denied.status).toBe(422);
        expect(await denied.json()).toMatchObject({ code: 'vision_permission_required' });
        expect(denied.headers.get('cache-control')).toContain('no-store');
        expect(fetchSpy).not.toHaveBeenCalled();
        body.set('allowVision', 'true');
        const result = await POST(new NextRequest('http://localhost/api/resident/utility-accounts/read-bill', { method: 'POST', body }));
        expect(result.status).toBe(200);
        expect(await result.json()).toMatchObject({ customerNumber: '555', provider: 'metrogas', source: 'vision' });
        expect(String(fetchSpy.mock.calls[0][1]?.body)).toContain('application/pdf');
        const estimate = vi.mocked(enforceAiBudget).mock.calls.at(-1)?.[0]?.estimatedPromptTokens ?? 0;
        expect(estimate).toBeGreaterThanOrEqual(2_300);
        fetchSpy.mockRestore();
        delete process.env.GEMINI_API_KEY;
    });

    it('deja vacíos los datos dudosos y no reutiliza la fecha de emisión', () => {
        expect(parsePersonalBill('Emisión 06/11/2026 Vencimiento 31/11/2026 Total a pagar $20.000 Total a pagar $40.000')).toEqual(empty);
        expect(parsePersonalBill('RUT 11.222.333-4 Fecha de emisión: 10/10/2026 Vence 20/10/2026')).toEqual({ ...empty, dueDate: '2026-10-20' });
    });

    it('lee el período y la empresa, y no elige si hay dos', () => {
        expect(parsePersonalBill('Metrogas N° de cliente 55-1 Periodo 01/09/2026 al 30/09/2026 Total a pagar $10.000 Vence 10/10/2026'))
            .toMatchObject({ provider: 'metrogas', servicePeriod: '2026-09', customerNumber: '55-1', amount: 10000 });
        expect(parsePersonalBill('Enel y CGE N° de cliente 123 Periodo octubre 2026 Periodo noviembre 2026').provider).toBeNull();
        expect(parsePersonalBill('Enel y CGE N° de cliente 123 Periodo octubre 2026 Periodo noviembre 2026').servicePeriod).toBeNull();
        expect(pdfUsesTextPath('hola', parsePersonalBill('N° de cliente 123456'))).toBe(true);
        expect(pdfUsesTextPath('', empty)).toBe(false);
        expect(hasBillData(empty)).toBe(false);
    });

    it('la visión no inventa fechas ni montos ilegibles', () => {
        expect(visionToPersonalBill({ customerNumber: '12.345-6', company: 'Lipigas', amount: 0, dueDate: '31/11/2026', servicePeriod: '2026-13' }))
            .toEqual({ customerNumber: '12345-6', dueDate: null, amount: null, provider: 'lipigas', company: 'Lipigas', servicePeriod: null, source: 'vision' });
    });

    it('reconoce foto, PDF y HEIC por la firma del archivo', () => {
        expect(classifyBillFile({ name: 'boleta.HEIC', type: '' })).toBe('heic');
        expect(classifyBillFile({ name: 'notas.txt', type: 'text/plain' })).toBeNull();
        const heic = new Uint8Array(16);
        heic.set(Buffer.from('ftypheic'), 4);
        expect(sniffBillBytes(heic)).toBe('heic');
        expect(sniffBillBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0x00]))).toBe('jpeg');
        expect(sniffBillBytes(Uint8Array.from(Buffer.from('%PDF-1.4')))).toBe('pdf');
    });

    it('las propuestas personales no las lee la administración', () => {
        const sql = readFileSync('supabase/migrations/20261130180000_resident_personal_bill_inbox.sql', 'utf8');
        expect(sql).toContain('USING (user_id = auth.uid())');
        expect(sql).not.toMatch(/get_my_role/);
        expect(sql).toContain('REVOKE ALL ON public.resident_bill_proposals FROM anon, authenticated');
        expect(sql).toContain('REVOKE ALL ON public.resident_bill_inboxes FROM anon, authenticated');
        expect(sql).toContain('UNIQUE (user_id, email_id, attachment_id)');
        expect(sql).not.toContain('GRANT SELECT, INSERT');
        const schema = readFileSync('schema.sql', 'utf8');
        const section = schema.slice(schema.indexOf('resident_bill_inboxes'), schema.indexOf('community_boats'));
        expect(section).toContain('ENABLE ROW LEVEL SECURITY');
        expect(section).toContain('resident_bill_inboxes_owner');
        expect(section).toContain('resident_bill_proposals_owner');
        expect(section).toContain('REVOKE ALL ON public.resident_bill_inboxes FROM anon, authenticated');
        expect(section).toContain('UNIQUE (user_id, email_id, attachment_id)');
    });
});
