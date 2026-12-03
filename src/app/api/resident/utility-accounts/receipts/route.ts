import { NextRequest, NextResponse } from 'next/server';
import { enforceDistributedRateLimit } from '@/lib/security/rateLimit';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';
import { parseUtilityReceiptKey, UTILITY_RECEIPT_LIMIT } from '@/lib/utilities/receiptKeys';
import { addUtilityReceipt, deleteUtilityReceipt, listUtilityReceiptKeys, readUtilityReceipt, UtilityReceiptError } from '@/lib/utilities/utilityReceiptStore';

export const runtime = 'nodejs';

const privateHeaders = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie' };

async function handle(request: NextRequest, mode: 'get' | 'post' | 'delete') {
    try {
        const profile = await getAuthenticatedAgentProfile();
        if (!profile) throw new UtilityReceiptError('Inicia sesión para acceder a tus comprobantes.', 401);
        const limited = await enforceDistributedRateLimit(request, 'resident.utility_receipts', { limit: 24, windowMs: 60_000 });
        if (limited) {
            limited.headers.set('Cache-Control', privateHeaders['Cache-Control']);
            return limited;
        }
        if (mode !== 'get' && request.headers.get('sec-fetch-site') === 'cross-site') {
            throw new UtilityReceiptError('No se autorizó esta solicitud.', 403);
        }
        const query = request.nextUrl.searchParams;
        if (mode === 'get' && !query.size) {
            return NextResponse.json({ receipts: await listUtilityReceiptKeys(profile.id) }, { headers: privateHeaders });
        }
        const key = parseUtilityReceiptKey(query);
        if (!key) throw new UtilityReceiptError('Selecciona un pago del historial.', 400);

        if (mode === 'get') {
            const receipt = await readUtilityReceipt(profile.id, key);
            return new NextResponse(receipt.bytes, { headers: {
                ...privateHeaders,
                'Content-Type': receipt.mime,
                'Content-Disposition': `attachment; filename="${receipt.name}"`,
                'Content-Security-Policy': "default-src 'none'; sandbox",
                'X-Content-Type-Options': 'nosniff',
            } });
        }
        if (mode === 'delete') {
            await deleteUtilityReceipt(profile.id, key);
            return NextResponse.json({ ok: true }, { headers: privateHeaders });
        }

        if (Number(request.headers.get('content-length')) > UTILITY_RECEIPT_LIMIT + 65_536) {
            throw new UtilityReceiptError('El comprobante debe pesar hasta 1,5 MB.', 413);
        }
        const form = await request.formData().catch(() => null);
        const file = form?.get('file');
        if (!(file instanceof File)) throw new UtilityReceiptError('Selecciona un archivo para adjuntar.', 400);
        await addUtilityReceipt(profile.id, key, file);
        return NextResponse.json({ receipt: key }, { status: 201, headers: privateHeaders });
    } catch (error) {
        if (!(error instanceof UtilityReceiptError)) console.error('[utility-receipts] private receipt request failed');
        return NextResponse.json({ error: error instanceof UtilityReceiptError ? error.message : 'No pudimos acceder al comprobante. Inténtalo de nuevo.' },
            { status: error instanceof UtilityReceiptError ? error.status : 500, headers: privateHeaders });
    }
}

export async function GET(request: NextRequest) { return handle(request, 'get'); }
export async function POST(request: NextRequest) { return handle(request, 'post'); }
export async function DELETE(request: NextRequest) { return handle(request, 'delete'); }
