import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { PDFDocument } from 'pdf-lib';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
    profile: vi.fn(),
    admin: vi.fn(),
}));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: sdk.profile }));
vi.mock('@/lib/security/rateLimit', () => ({ enforceDistributedRateLimit: async () => null }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({ getSupabaseAdmin: sdk.admin }));
import { GET, POST, DELETE } from '@/app/api/resident/utility-accounts/receipts/route';
import { prepareUtilityReceipt } from '@/lib/utilities/utilityReceiptStore';

const sql = readFileSync('supabase/migrations/20261203210000_private_utility_receipts.sql', 'utf8');
const db = new PGlite();
const OWNER = '10000000-0000-0000-0000-000000000001';
const OTHER = '10000000-0000-0000-0000-000000000002';
const ACCOUNT = '20000000-0000-0000-0000-000000000001';
const DATE = '2026-12-01T14:00:00.000Z';
const PERIOD = '2026-11';
const URL_BASE = 'https://conviveconnect.com/api/resident/utility-accounts/receipts';
const URL_ONE = URL_BASE + '?' + new URLSearchParams({ accountId: ACCOUNT, recordedAt: DATE, period: PERIOD });
const pay = [{ period: PERIOD, paidAt: DATE, amount: 1234 }];

async function asService<T>(operation: (tx: Pick<PGlite, 'query'>) => Promise<T>) {
    try {
        return await db.transaction(async tx => {
            await tx.exec('SET LOCAL ROLE service_role');
            return { data: await operation(tx), error: null };
        });
    } catch (error) {
        return { data: null, error };
    }
}

type TestRow = { account_id: string; recorded_at: string; period: string; mime_type?: string; content?: string };
type TestAdminTable = {
    select: (columns: string) => TestAdminTable;
    delete: () => TestAdminTable;
    eq: (column: string, value: string) => TestAdminTable;
    maybeSingle: () => Promise<{ data: TestRow | null; error: unknown }>;
    then: (resolve: (result: { data: TestRow[] | null; error: unknown }) => unknown) => Promise<unknown>;
};

beforeAll(async () => {
    await db.exec(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
        ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO anon, authenticated, service_role;
        CREATE TABLE public.profiles (id uuid PRIMARY KEY);
        CREATE TABLE public.resident_utility_accounts (
            id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
            paid_history jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(paid_history) = 'array')
        );
    `);
    await db.exec(sql);
    // Idempotencia del esquema y persistencia de privilegios limitados.
    await db.exec(sql);
    await db.query('INSERT INTO public.profiles (id) VALUES ($1),($2)', [OWNER, OTHER]);
    await db.query('INSERT INTO public.resident_utility_accounts (id, user_id, paid_history) VALUES ($1, $2, $3)', [ACCOUNT, OWNER, JSON.stringify(pay)]);
    sdk.admin.mockImplementation(() => ({
        rpc: (name: string, args: Record<string, string>) => {
            expect(name).toBe('add_resident_utility_receipt');
            return asService(tx => tx.query('SELECT public.add_resident_utility_receipt($1,$2,$3,$4,$5,$6::text::bytea)', Object.values(args)));
        },
        from: (table: string) => {
            expect(table).toBe('resident_utility_receipts');
            let deleting = false;
            let columns = '';
            const predicates: string[] = [];
            const values: string[] = [];
            const execute = () => asService(async tx => {
                const where = predicates.length ? ' WHERE ' + predicates.join(' AND ') : '';
                const output = columns.replace(/\bcontent\b/g, "('\\x' || encode(content, 'hex')) AS content");
                const statement = deleting ? `DELETE FROM public.${table}${where} RETURNING ${output}`
                    : `SELECT ${output} FROM public.${table}${where}`;
                return (await tx.query<TestRow>(statement, values)).rows;
            });
            const chain: TestAdminTable = {
                select: value => { columns = value; return chain; },
                delete: () => { deleting = true; return chain; },
                eq: (column, value) => { values.push(value); predicates.push(`${column} = $${values.length}`); return chain; },
                maybeSingle: async () => {
                    const { data, error } = await execute();
                    return { data: data?.[0] ?? null, error };
                },
                then: async resolve => resolve(await execute()),
            };
            return chain;
        },
    }));
});

afterAll(async () => { await db.close(); });
function user(id?: string) { sdk.profile.mockResolvedValue(id ? { id } : null); }
function get(url = URL_ONE) { return GET(new NextRequest(url)); }
function remove() { return DELETE(new NextRequest(URL_ONE, { method: 'DELETE' })); }
function upload(file: File, url = URL_ONE) {
    const body = new FormData();
    body.set('file', file);
    return POST(new NextRequest(url, { method: 'POST', body }));
}
async function fixture() {
    const document = await PDFDocument.create();
    document.addPage();
    return new File([new Uint8Array(await document.save())], 'nombre-privado-de-prueba.pdf', { type: 'application/pdf' });
}

describe('comprobantes privados del historial', () => {
    it('revoca los privilegios por defecto y RPC a los roles sin acceso', async () => {
        for (const role of ['anon', 'authenticated']) {
            const { rows } = await db.query<{ direct: boolean; rpc: boolean }>(`SELECT
                has_table_privilege($1, 'public.resident_utility_receipts', 'SELECT,INSERT,UPDATE,DELETE') AS direct,
                has_function_privilege($1, 'public.add_resident_utility_receipt(uuid,uuid,text,text,text,bytea)', 'EXECUTE') AS rpc`, [role]);
            expect(rows[0]).toEqual({ direct: false, rpc: false });
        }
        const { rows } = await db.query<{ insert: boolean; read: boolean }>(`SELECT
            has_table_privilege('service_role', 'public.resident_utility_receipts', 'INSERT') AS insert,
            has_table_privilege('service_role', 'public.resident_utility_receipts', 'SELECT') AS read`);
        expect(rows[0]).toEqual({ insert: false, read: true });
    });

    it('protege el ciclo completo: guarda, descarga y elimina solo del titular y del pago exacto', async () => {
        const file = await fixture();
        user();
        expect((await upload(file)).status).toBe(401);

        user(OTHER);
        expect((await upload(file)).status).toBe(404);
        expect((await get()).status).toBe(404);
        expect(await (await get(URL_BASE)).json()).toEqual({ receipts: [] });
        expect((await remove()).status).toBe(404);

        user(OWNER);
        const created = await upload(file);
        expect(created.status).toBe(201);
        expect(created.headers.get('cache-control')).toContain('no-store');
        expect(await (await get(URL_BASE)).json()).toEqual({ receipts: [{ accountId: ACCOUNT, period: PERIOD, recordedAt: DATE }] });
        expect((await upload(file)).status).toBe(409);
        expect((await get(URL_ONE.replace('2026-11', '2026-10'))).status).toBe(404);

        user(OTHER);
        expect((await get()).status).toBe(404);
        expect((await remove()).status).toBe(404);
        user(OWNER);
        const downloaded = await get();
        expect(downloaded.status).toBe(200);
        expect(downloaded.headers.get('content-disposition')).toBe('attachment; filename="comprobante-2026-11.pdf"');
        expect(downloaded.headers.get('x-content-type-options')).toBe('nosniff');
        expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(Buffer.from(await file.arrayBuffer()));
        expect((await remove()).status).toBe(200);
        expect((await get()).status).toBe(404);
    });

    it('limpia el archivo al desmarcar/evictar el pago y al quitar la cuenta', async () => {
        user(OWNER);
        expect((await upload(await fixture())).status).toBe(201);
        // El mismo período con otra marca ya no es el registro al que se adjuntó.
        await db.query('UPDATE public.resident_utility_accounts SET paid_history = $1 WHERE id = $2', [JSON.stringify([{ period: PERIOD, paidAt: '2026-12-02T10:00:00.000Z' }]), ACCOUNT]);
        expect((await get()).status).toBe(404);
        expect((await upload(await fixture())).status).toBe(404);

        await db.query('UPDATE public.resident_utility_accounts SET paid_history = $1 WHERE id = $2', [JSON.stringify(pay), ACCOUNT]);
        expect((await upload(await fixture())).status).toBe(201);
        await db.query('DELETE FROM public.resident_utility_accounts WHERE id = $1', [ACCOUNT]);
        expect(await (await get(URL_BASE)).json()).toEqual({ receipts: [] });
    });

    it('rechaza archivos sin contenido válido y no conserva metadatos de imágenes', async () => {
        const invalid = new File(['<svg onload="x"></svg>'], 'supuesto.jpg', { type: 'image/jpeg' });
        await expect(prepareUtilityReceipt(invalid)).rejects.toMatchObject({ status: 415 });
        const tooLarge = new File([new Uint8Array(1_572_865)], 'grande.pdf', { type: 'application/pdf' });
        await expect(prepareUtilityReceipt(tooLarge)).rejects.toMatchObject({ status: 413 });
        const jpg = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } }).jpeg().withMetadata().toBuffer();
        const image = await prepareUtilityReceipt(new File([Uint8Array.from(jpg)], 'foto.jpg', { type: 'image/jpeg' }));
        expect(image.mime).toBe('image/jpeg');
        expect((await sharp(image.bytes).metadata()).exif).toBeUndefined();
    });
});
