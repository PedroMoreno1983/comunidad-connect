import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
try {
  await db.exec('create role anon; create role authenticated; create role service_role;');
  const migration = readFileSync('supabase/migrations/20261226045000_lider_rotation_watchdog.sql', 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(readFileSync('scripts/test-lider-watchdog.sql', 'utf8'));
  await db.exec("update lider_ops.rotation set last_start=now()-interval '3 hours'");
  const claims = await Promise.all(Array.from({length: 20}, (_, i) =>
    db.query("select public.claim_lider_rotation($1,'') as granted", [String(i)])));
  assert.equal(claims.filter(r => r.rows[0].granted).length, 1);
  console.log('Watchdog tests passed, one grant for 20 competing claims');
} finally {
  await db.close();
}
