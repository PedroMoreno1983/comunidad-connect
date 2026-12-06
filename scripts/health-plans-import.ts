/**
 * Carga manual de los planes de isapre (lo mismo que hace el cron mensual
 * /api/health/plans/cron). Uso:
 *
 *   npx vite-node scripts/health-plans-import.ts                   # descarga el último período
 *   npx vite-node scripts/health-plans-import.ts -- <planes.zip> <coberturas.zip> [<arancel.zip>]
 *
 * Lee NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY de .env.local.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { importHealthPlans } from '../src/lib/health/importer';

function loadEnv(file: string) {
    try {
        for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
            const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
            if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^"|"$/g, '');
        }
    } catch {
        // Sin .env.local: se usan las variables del entorno.
    }
}

async function main() {
    loadEnv('.env.local');
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.');
    const [plansPath, coveragePath, arancelPath] = process.argv.slice(2).filter(arg => arg !== '--');
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const started = Date.now();
    const result = await importHealthPlans(supabase, {
        plansZip: plansPath ? new Uint8Array(readFileSync(plansPath)) : undefined,
        coverageZip: coveragePath ? new Uint8Array(readFileSync(coveragePath)) : undefined,
        arancelZip: arancelPath ? new Uint8Array(readFileSync(arancelPath)) : undefined,
    });
    console.log(JSON.stringify({ ...result, seconds: Math.round((Date.now() - started) / 1000) }));
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
