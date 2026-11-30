import { describe, expect, it } from 'vitest';
import { createMoneyDb } from '../fixtures/moneyDb';

describe('migración del reenvío personal', () => {
    it('crea las tablas privadas y el período de la boleta', async () => {
        const { db } = await createMoneyDb();
        const tables = await db.query<{ relname: string; relrowsecurity: boolean }>(
            `SELECT relname, relrowsecurity FROM pg_class
             WHERE relname IN ('resident_bill_inboxes', 'resident_bill_proposals') AND relkind = 'r'`,
        );
        expect(tables.rows).toHaveLength(2);
        expect(tables.rows.every(row => row.relrowsecurity)).toBe(true);
        const policies = await db.query<{ polname: string; polroles: string }>(
            `SELECT polname, polroles::text FROM pg_policy
             WHERE polrelid = 'public.resident_bill_proposals'::regclass`,
        );
        expect(policies.rows.map(row => row.polname).sort()).toEqual([
            'resident_bill_proposals_owner',
            'resident_bill_proposals_service_role',
        ]);
        const column = await db.query<{ column_name: string }>(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'resident_utility_accounts' AND column_name = 'bill_period'`,
        );
        expect(column.rows).toHaveLength(1);
        await db.close();
    }, 180_000);
});
