import { createInflateRaw } from 'node:zlib';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { HealthBenefitKey, HealthCoverageSummary } from '../types/health';
import {
    addArancelLine, addBenefitLine, addCoverageLine, arancelZipUrl, candidatePeriods, coverageZipUrl, parsePlanLine, planArancel, plansZipUrl,
    resolveArancelId, resolveBenefits, summarizeCoverage, zipEntryStart,
    type ArancelValues, type BenefitLine, type HealthPlanRow,
} from './superintendencia';

/**
 * Carga mensual de los planes de isapre desde los datos abiertos de la
 * Superintendencia de Salud. Busca el período más reciente publicado, guarda
 * los planes individuales (en venta o con afiliados) con un resumen de su
 * cobertura, y borra los que ya no aparecen. Recibe el cliente de Supabase
 * para poder correr también fuera de Next (scripts/health-plans-import.ts).
 */

const BATCH = 1000;

/** Empieza con la firma de un ZIP («PK\x03\x04»). */
export function isZip(data: Uint8Array): boolean {
    return data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
}

async function download(url: string): Promise<Uint8Array | null> {
    const response = await fetch(url, { headers: { 'User-Agent': 'ConviveConnect/1.0 (datos abiertos)' } });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Superintendencia respondió ${response.status} para ${url}`);
    const data = new Uint8Array(await response.arrayBuffer());
    // Un período aún no publicado no responde 404: responde 200 con una página HTML.
    return isZip(data) ? data : null;
}

/** Líneas del único archivo de un ZIP, sin descomprimirlo entero en memoria. */
export async function* zipLines(zip: Uint8Array): AsyncGenerator<string> {
    const { method, offset } = zipEntryStart(zip);
    const data = Readable.from([Buffer.from(zip.buffer, zip.byteOffset + offset, zip.byteLength - offset)]);
    const stream = method === 8 ? data.pipe(createInflateRaw()) : data;
    stream.setEncoding('latin1');
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        if (line) yield line;
    }
}

export interface HealthImportResult {
    period: string;
    plans: number;
    selling: number;
    withCoverage: number;
    /** Planes en venta con la bonificación de al menos una prestación frecuente. */
    withBenefits: number;
    /** Planes en venta cuyo arancel se encontró en «Arancel Isapre» (para convertir topes en veces arancel). */
    withArancel: number;
    removed: number;
}

export async function importHealthPlans(supabase: SupabaseClient, options: { period?: string; plansZip?: Uint8Array; coverageZip?: Uint8Array; arancelZip?: Uint8Array; now?: Date } = {}): Promise<HealthImportResult> {
    let period = options.period ?? '';
    let plansZip = options.plansZip ?? null;
    if (!plansZip) {
        for (const candidate of period ? [period] : candidatePeriods(options.now ?? new Date())) {
            plansZip = await download(plansZipUrl(candidate));
            if (plansZip) { period = candidate; break; }
        }
    }
    if (!plansZip) throw new Error('No encontré un archivo de planes publicado en los últimos meses.');

    const rows: HealthPlanRow[] = [];
    const planAranceles = new Map<string, { isapreCode: number; arancelId: string }>();
    for await (const line of zipLines(plansZip)) {
        const row = parsePlanLine(line);
        if (!row) continue;
        rows.push(row);
        const arancel = planArancel(line);
        if (arancel) planAranceles.set(arancel.key, arancel);
    }
    if (rows.length < 1000) throw new Error(`El archivo de planes de ${period} trae solo ${rows.length} planes: no lo cargo.`);
    period = period || rows[0].period;
    if (!/^\d{4}(0[1-9]|1[0-2])$/.test(period) || rows.some(row => row.period !== period)) {
        throw new Error('El archivo mezcla períodos o no corresponde al mes solicitado.');
    }

    const selling = new Set(rows.filter(row => row.selling).map(row => `${row.isapre_code}|${row.plan_code}`));
    const coverage = new Map<string, Record<keyof HealthCoverageSummary, number[]>>();
    const benefitLines = new Map<string, Partial<Record<HealthBenefitKey, BenefitLine>>>();
    const coverageZip = options.coverageZip ?? await download(coverageZipUrl(period));
    if (coverageZip) {
        for await (const line of zipLines(coverageZip)) {
            if (line.split('|', 2)[1] !== period) throw new Error('La cobertura corresponde a otro período.');
            addCoverageLine(coverage, line, selling);
            addBenefitLine(benefitLines, line, selling);
        }
    }

    if (!coverage.size || !benefitLines.size) throw new Error('Sin cobertura y prestaciones verificables no se reemplaza el catálogo.');

    // El arancel del año del período; a comienzos de año puede no estar publicado todavía.
    const arancelValues: ArancelValues = new Map();
    let arancelZip = options.arancelZip ?? null;
    if (!arancelZip) {
        const year = Number(period.slice(0, 4));
        for (const candidate of [year, year - 1]) {
            arancelZip = await download(arancelZipUrl(String(candidate)));
            if (arancelZip) break;
        }
    }
    if (arancelZip) {
        for await (const line of zipLines(arancelZip)) addArancelLine(arancelValues, line);
    }
    const knownAranceles = new Set([...arancelValues.keys()].map(key => key.split('|').slice(0, 2).join('|')));

    let withArancel = 0;
    const records = rows.map(row => {
        const key = `${row.isapre_code}|${row.plan_code}`;
        const entry = coverage.get(key);
        const lines = benefitLines.get(key);
        const declared = planAranceles.get(key);
        const arancelId = declared ? resolveArancelId(declared.isapreCode, declared.arancelId, knownAranceles) : null;
        if (arancelId && selling.has(key)) withArancel++;
        return {
            ...row,
            coverage: entry ? summarizeCoverage(entry) : null,
            benefits: lines ? resolveBenefits(lines, arancelId ? { isapreCode: row.isapre_code, arancelId } : null, arancelValues) : null,
            updated_at: new Date().toISOString(),
        };
    });
    for (let index = 0; index < records.length; index += BATCH) {
        const { error } = await supabase.from('health_plans').upsert(records.slice(index, index + BATCH), { onConflict: 'isapre_code,plan_code' });
        if (error) throw new Error(`No se guardaron los planes: ${error.message}`);
    }
    const { count: removed, error: deleteError } = await supabase.from('health_plans')
        .delete({ count: 'exact' }).neq('period', period);
    if (deleteError) throw new Error(`No se borraron los planes antiguos: ${deleteError.message}`);

    const result = {
        period, plans: records.length, selling: selling.size, withCoverage: coverage.size,
        withBenefits: benefitLines.size, withArancel, removed: removed ?? 0,
    };
    const { error: logError } = await supabase.from('health_data_loads').insert({
        period, plans: result.plans, selling: result.selling, with_coverage: result.withCoverage,
    });
    if (logError) throw new Error(`No se registró la carga: ${logError.message}`);
    return result;
}
