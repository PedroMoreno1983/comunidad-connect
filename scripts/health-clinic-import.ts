/** Offline batch validation. Never publishes, contacts a source or writes to Supabase. */
import { createHash } from 'node:crypto';
import { constants, closeSync, fstatSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { HEALTH_CURATED_CLINIC_EVIDENCE, HEALTH_IMPORTED_CLINICS, HEALTH_CLINIC_EVIDENCE } from '../src/lib/health/clinicCoverage';
import { validateClinicImport } from '../src/lib/health/clinicEvidence/validateImport';
import { parsePlanLine, zipEntryStart } from '../src/lib/health/superintendencia';

function localFile(path: string, limit: number) {
    const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = fstatSync(descriptor);
        if (!stat.isFile() || stat.size === 0 || stat.size > limit) throw new Error('Archivo local inválido o demasiado grande');
        const contents = readFileSync(descriptor);
        if (contents.length !== stat.size) throw new Error('El archivo local cambió durante la lectura');
        return contents;
    } finally {
        closeSync(descriptor);
    }
}

const MB = 1024 * 1024;
function main() {
    const args = process.argv.slice(2);
    const [plansPath, manifestPath, pdfDir, outputFlag, outputFile] = args;
    if (args.length !== 3 && !(args.length === 5 && outputFlag === '--stage' && outputFile)) {
        throw new Error('Uso: ./node_modules/.bin/jiti scripts/health-clinic-import.ts <Planes_de_Salud.zip> <indice-revisado.json> <carpeta-pdf> [--stage <salida-nueva.json>]');
    }
    const zip = localFile(plansPath, 30 * MB);
    const { method, offset } = zipEntryStart(zip);
    const raw = zip.subarray(offset);
    const official = method === 8 ? inflateRawSync(raw, { maxOutputLength: 100 * MB }) : raw;
    const catalog = official.toString('latin1').split(/\r?\n/).flatMap(line => {
        const row = parsePlanLine(line);
        return row?.selling ? [row] : [];
    });
    const period = catalog[0]?.period;
    if (!period || catalog.length < 1000 || catalog.some(row => row.period !== period)) {
        throw new Error('Usa el ZIP oficial completo de un único corte de planes');
    }
    const input: unknown = JSON.parse(localFile(manifestPath, 32 * MB).toString('utf8'));
    const root = realpathSync(pdfDir);
    const result = validateClinicImport(input, catalog, period, {
        branches: { ...HEALTH_IMPORTED_CLINICS },
        evidence: HEALTH_CLINIC_EVIDENCE.slice(HEALTH_CURATED_CLINIC_EVIDENCE.length),
    }, HEALTH_CURATED_CLINIC_EVIDENCE, name => {
        const document = localFile(join(root, name), 20 * MB);
        if (!document.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('El archivo no es PDF');
        const extracted = spawnSync('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-'], {
            input: document, encoding: 'utf8', maxBuffer: 4 * MB, timeout: 15_000,
        });
        if (extracted.error || extracted.status !== 0) throw new Error('No se pudo leer el PDF con pdftotext (Poppler)');
        const pages = extracted.stdout.split('\f');
        if (pages.at(-1) === '') pages.pop();
        if (!pages.length || pages.length > 500) throw new Error('Cantidad de páginas del PDF inválida');
        return { sha256: createHash('sha256').update(document).digest('hex'), pages };
    });
    if (outputFile) writeFileSync(outputFile, JSON.stringify(result.data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ period, newSitePlanMatches: result.added, alreadyPublished: result.unchanged,
        staged: Boolean(outputFile), published: false }));
}

try { main(); } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
