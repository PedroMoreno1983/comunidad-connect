/**
 * Interesados que entran solos al CRM de DataWise (WhatsApp y formulario web)
 * y gasto de IA de los números sin comunidad. Corre en Postgres (PGlite) con
 * las migraciones reales del CRM: índices únicos, restricciones y permisos.
 */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Row = Record<string, unknown>;
const pg = vi.hoisted(() => ({ db: null as unknown }));
const db = () => pg.db as PGlite;

async function run(sql: string, params: unknown[]) {
    try {
        const { rows } = await db().query<Row>(sql, params);
        return { data: rows[0] ?? null, error: null };
    } catch (error) {
        return { data: null, error: { code: (error as { code?: string }).code, message: String(error) } };
    }
}

/** Lo justo de supabase-js que usan estos servicios. */
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({
        from(table: string) {
            const where: string[] = [];
            const params: unknown[] = [];
            let set = '';
            const bind = (value: unknown) => `$${params.push(value !== null && typeof value === 'object' ? JSON.stringify(value) : value)}`;
            const q = {
                select: () => q,
                limit: () => q,
                eq(column: string, value: unknown) {
                    where.push(`${column.replace(/->>(\w+)$/, "->>'$1'")} = ${bind(value)}`);
                    return q;
                },
                update(row: Row) {
                    set = Object.entries(row).map(([key, value]) => `${key} = ${bind(value)}`).join(', ');
                    return q;
                },
                insert(row: Row) {
                    const values = Object.values(row).map(bind).join(', ');
                    return run(`insert into public.${table} (${Object.keys(row).join(', ')}) values (${values}) returning *`, params);
                },
                maybeSingle: () => run(set
                    ? `update public.${table} set ${set} where ${where.join(' and ')} returning *`
                    : `select * from public.${table} where ${where.join(' and ')} limit 1`, params),
            };
            return q;
        },
    }),
}));

import { interestPriority, newContact, readInterest, type Lead } from '@/lib/datawiseCRM';
import { logInterest, saveInterestedLead } from '@/lib/server/datawiseLeads';

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');
const PHONE = '+56911112222';
const leads = async () => (await db().query<Lead>('select * from public.datawise_crm order by id')).rows;
const fromWhatsApp = (data: Row, phone = PHONE) => saveInterestedLead({ data, phone, channel: 'WhatsApp' });

beforeAll(async () => {
    pg.db = new PGlite();
    await db().exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth; create table auth.users (id uuid primary key);
        create table public.ai_usage_events (
            community_id uuid, user_id uuid, module text not null, status text not null default 'success',
            estimated_cost_cents numeric(12,4) not null, created_at timestamptz not null default now());
    `);
    await db().exec(migration('20261221160000_datawise_crm.sql'));
    await db().exec(migration('20261221160100_datawise_crm_members.sql'));
    await db().exec(migration('20261221213000_datawise_crm_coco_leads.sql'));
}, 60_000);
afterAll(() => db().close());
beforeEach(() => db().exec('delete from public.datawise_crm; delete from public.ai_usage_events;'));

describe('ficha del interesado', () => {
    it('crea la ficha con prioridad, tarea para hoy y la conversación', async () => {
        expect(await fromWhatsApp({ name: 'Ana', role: 'administrador', communities: 4, region: 'Valparaíso', need: 'Ordenar la cobranza' })).toBe('created');
        const [lead] = await leads();
        expect(lead).toMatchObject({ stage: 'Nuevo', next_step: 'Contactar al interesado', version: 1 });
        expect(lead.contact).toMatchObject({ name: 'Ana', phone: PHONE, mail: '', p: 'A', reg: 'Valparaíso', canal: 'WhatsApp' });
        expect(lead.due).toBeTruthy();
        expect(lead.activities).toHaveLength(1);
        expect(lead.activities[0]).toMatchObject({ kind: 'WhatsApp', actor: 'CoCo' });
        expect(lead.activities[0].text).toContain('Ordenar la cobranza');
    });

    it('admite varias fichas sin correo y ninguna sin correo ni teléfono', async () => {
        expect(await fromWhatsApp({})).toBe('created');
        expect(await fromWhatsApp({}, '+56933334444')).toBe('created');
        expect(await leads()).toHaveLength(2);
        expect(await saveInterestedLead({ data: { name: 'Ana' }, channel: 'Formulario web' })).toBe('failed');
        await expect(db().query(`insert into public.datawise_crm (contact) values ('{"name":"x","mail":"","g":[],"tipo":"","p":"C"}')`))
            .rejects.toThrow('datawise_crm_reachable');
    });

    it('completa la misma ficha sin pisar lo que escribió el equipo', async () => {
        await fromWhatsApp({ role: 'comité' });
        await db().exec(`update public.datawise_crm set stage = 'Contactado', next_step = 'Llamar el martes',
            contact = contact || '{"name":"Ana Pérez (comité)"}'`);
        expect(await fromWhatsApp({ name: 'Ana', role: 'comité', units: 200, mail: 'ana@example.org' })).toBe('updated');
        const [lead, ...others] = await leads();
        expect(others).toEqual([]);
        expect(lead).toMatchObject({ stage: 'Contactado', next_step: 'Llamar el martes', version: 2 });
        expect(lead.contact).toMatchObject({ name: 'Ana Pérez (comité)', mail: 'ana@example.org', p: 'A' });
        expect(lead.activities).toHaveLength(1);
    });

    it('no toca la ficha de quien pidió no ser contactado', async () => {
        await fromWhatsApp({ name: 'Ana' });
        await db().exec(`update public.datawise_crm set blocked = true, reason = 'Lo pidió', due = null, next_step = ''`);
        const before = await leads();
        expect(await fromWhatsApp({ name: 'Ana', communities: 9 })).toBe('excluded');
        expect(await leads()).toEqual(before);
    });

    it('un correo que ya es de otra ficha no la mezcla ni pierde al interesado', async () => {
        await saveInterestedLead({ data: { name: 'Luis', mail: 'luis@example.org' }, channel: 'Formulario web' });
        expect(await fromWhatsApp({ name: 'Ana', mail: 'luis@example.org' })).toBe('created');
        const [luis, ana] = await leads();
        expect(luis.contact).toMatchObject({ name: 'Luis', phone: '' });
        expect(luis.version).toBe(1);
        expect(ana.contact).toMatchObject({ name: 'Ana', mail: '', phone: PHONE });
        expect(ana.activities[0].text).toContain('luis@example.org');
        expect(await fromWhatsApp({ name: 'Ana', mail: 'luis@example.org', units: 40 })).toBe('updated');
    });

    it('dos mensajes simultáneos terminan en una sola ficha', async () => {
        const results = await Promise.all([fromWhatsApp({ name: 'Ana' }), fromWhatsApp({ name: 'Ana', units: 80 })]);
        expect(results.sort()).toEqual(['created', 'updated']);
        expect(await leads()).toHaveLength(1);
    });

    it('el formulario web encuentra la ficha por correo', async () => {
        const form = { name: 'Ana', mail: 'ana@example.org', company: 'Edificio Sol', need: 'Demo' };
        expect(await saveInterestedLead({ data: form, channel: 'Formulario web' })).toBe('created');
        expect(await saveInterestedLead({ data: form, channel: 'Formulario web' })).toBe('updated');
        expect((await leads())[0].contact.canal).toBe('Formulario web');
    });
});

describe('datos que da el visitante', () => {
    it('descarta lo que no sirve', () => {
        expect(readInterest({ name: 7, units: -3, communities: 1.5, region: 'Mendoza', mail: 'no es correo', need: 'x'.repeat(900) }))
            .toMatchObject({ name: '', units: 0, communities: 0, region: '', mail: '', need: 'x'.repeat(400) });
    });

    it('prioriza por tamaño y rol', () => {
        const priority = (data: Row) => interestPriority(readInterest(data));
        expect(priority({ communities: 3 })).toBe('A');
        expect(priority({ units: 150 })).toBe('A');
        expect(priority({ role: 'comité' })).toBe('B');
        expect(priority({ role: 'residente' })).toBe('C');
    });

    it('la ficha manual acepta teléfono sin correo, pero no ninguno de los dos', () => {
        const manual = { name: 'Ana', mail: '', phone: '+56 9 1111 2222', tipo: 'Profesional', p: 'B', g: [13] } as Lead['contact'];
        expect(newContact(manual)).toMatchObject({ mail: '', phone: PHONE });
        expect(() => newContact({ ...manual, phone: '' })).toThrow();
    });

    it('otro día, CoCo agrega una anotación en vez de reemplazarla', () => {
        const entry = (at: string, text: string) => ({ id: at, kind: 'WhatsApp', at, text, actor: 'CoCo', created: at });
        const first = entry('2026-12-21T15:00:00.000Z', 'corto');
        expect(logInterest([first], entry('2026-12-21T16:00:00.000Z', 'más largo'))).toHaveLength(1);
        expect(logInterest([first], entry('2026-12-22T15:00:00.000Z', 'más largo'))).toHaveLength(2);
        expect(logInterest([{ ...first, actor: 'pedro' }], entry('2026-12-21T16:00:00.000Z', 'más largo'))).toHaveLength(2);
    });
});

describe('platform_ai_cost_cents', () => {
    it('suma solo el gasto del módulo sin comunidad ni persona, desde la fecha', async () => {
        await db().exec(`insert into public.ai_usage_events (community_id, user_id, module, status, estimated_cost_cents, created_at) values
            (null, null, 'coco.whatsapp.guest', 'success', 1.5, now()),
            (null, null, 'coco.whatsapp.guest', 'success', 2, now()),
            (null, null, 'coco.whatsapp.guest', 'blocked', 50, now()),
            (null, null, 'coco.whatsapp.guest', 'success', 50, now() - interval '2 days'),
            (null, null, 'otro', 'success', 50, now()),
            (gen_random_uuid(), null, 'coco.whatsapp.guest', 'success', 50, now()),
            (null, gen_random_uuid(), 'coco.whatsapp.guest', 'success', 50, now())`);
        const { rows } = await db().query<{ cost: string }>(`select public.platform_ai_cost_cents('coco.whatsapp.guest', now() - interval '1 day') as cost`);
        expect(Number(rows[0].cost)).toBe(3.5);
    });

    it('solo la puede ejecutar el servidor', async () => {
        const { rows } = await db().query(`select r, has_function_privilege(r, 'public.platform_ai_cost_cents(text, timestamptz)', 'execute') as ok
            from unnest(array['anon','authenticated','service_role']) r`);
        expect(rows).toEqual([{ r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true }]);
    });
});
