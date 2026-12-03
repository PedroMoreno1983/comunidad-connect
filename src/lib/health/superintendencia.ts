import { normalizeHealthPlanName } from './catalogText';
import type { HealthCareMode, HealthCoverageSummary } from '../types/health';

/**
 * Lectura de los archivos de datos abiertos de la Superintendencia de Salud
 * («Planes de Salud» y «Cobertura Planes»). Archivos planos separados por «|»,
 * en Latin-1. Campos según los diccionarios de datos oficiales (v1).
 * Sin alias de rutas: lo usa también el importador fuera de Next.
 */

export const DATA_BASE_URL = 'https://datos.superdesalud.gob.cl/archivos';

export function plansZipUrl(period: string): string {
    return `${DATA_BASE_URL}/Planes%20de%20Salud/${period.slice(0, 4)}/Planes_de_Salud_${period}.zip`;
}

export function coverageZipUrl(period: string): string {
    return `${DATA_BASE_URL}/Cobertura%20Planes/${period.slice(0, 4)}/Cobertura_Planes_Salud_${period}.zip`;
}

/** Períodos a probar, del más reciente al más antiguo (la publicación llega con ~2 meses de atraso). */
export function candidatePeriods(today: Date, back = 6): string[] {
    const periods: string[] = [];
    for (let offset = 1; offset <= back; offset++) {
        const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - offset, 1));
        periods.push(`${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    return periods;
}

const RESTRICTED: Record<string, string> = {
    '1': 'parto', '2': 'psiquiatría y psicología', '3': 'cirugía bariátrica', '4': 'cirugía refractiva', '5': 'otras prestaciones',
};

export interface HealthPlanRow {
    isapre_code: number;
    plan_code: string;
    name: string;
    period: string;
    selling: boolean;
    care_mode: HealthCareMode;
    regions: number[];
    price_unit: string;
    base_price: number;
    ambulatory_pct: number | null;
    hospital_pct: number | null;
    annual_cap_uf: number | null;
    restricts_birth: boolean;
    restricted_services: string[];
    last_adjustment: string | null;
    members: number;
}

function num(value: string | undefined): number | null {
    const text = value?.trim();
    if (!text) return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
}

function careMode(value: string): HealthCareMode {
    const text = value.toLowerCase();
    if (text.includes('preferente')) return 'preferente';
    if (text.includes('cerrado')) return 'cerrado';
    return 'libre_eleccion';
}

/** «NNSSN…»: cada carácter es una región, el 13 es la Metropolitana. */
export function regionsFromMask(mask: string): number[] {
    return [...mask.trim()].flatMap((char, index) => char.toUpperCase() === 'S' ? [index + 1] : []);
}

/**
 * Una línea del archivo de planes, o null si no se guarda. Se guardan los
 * planes individuales en venta o con afiliados: los primeros para comparar,
 * los segundos para reconocer el plan que la persona ya tiene.
 */
export function parsePlanLine(line: string): HealthPlanRow | null {
    const c = line.split('|');
    if (c.length < 33 || c[10] !== 'Individual') return null;
    const selling = c[8] === 'Si Comer.';
    const members = num(c[31]) ?? 0;
    if (!selling && members <= 0) return null;
    const isapre = num(c[1]);
    const finalPrice = num(c[23]) || num(c[15]);
    if (!isapre || !finalPrice || !c[2].trim()) return null;
    const restrictedCodes = c[13].trim() === '6' ? [] : [...c[13].trim()].filter(code => RESTRICTED[code]);
    const unit = c[14].trim();
    return {
        isapre_code: isapre,
        plan_code: c[2].trim().slice(0, 100),
        name: normalizeHealthPlanName(c[3].trim()).slice(0, 100),
        period: c[0].trim(),
        selling,
        care_mode: careMode(c[11]),
        regions: regionsFromMask(c[9]),
        price_unit: unit === 'UF' || unit === '7%' ? unit : unit === '$' || unit === 'Pesos' ? 'Pesos' : 'Otra',
        base_price: finalPrice,
        ambulatory_pct: num(c[26]),
        hospital_pct: num(c[27]),
        annual_cap_uf: c[29].trim() === 'UF' ? num(c[30]) : null,
        restricts_birth: c[12].toLowerCase().includes('reducida para el parto') || restrictedCodes.includes('1'),
        restricted_services: restrictedCodes.map(code => RESTRICTED[code]),
        last_adjustment: /^\d{6}$/.test(c[17].trim()) && c[17].trim() !== '000000' ? c[17].trim() : null,
        members,
    };
}

/**
 * Grupo de prestación según el capítulo del arancel Fonasa de libre
 * elección (dos primeros dígitos del código).
 */
export function coverageGroup(code: string): keyof HealthCoverageSummary | null {
    const chapter = Number(code.slice(0, 2));
    if (chapter === 1) return 'consultas';
    if (chapter === 2) return 'hospitalizacion';
    if (chapter === 3) return 'laboratorio';
    if (chapter === 4) return 'imagenes';
    if (chapter >= 11 && chapter <= 21) return 'cirugia';
    return null;
}

/** Acumula una línea de coberturas: ambulatoria para consultas y exámenes, hospitalaria para el resto. */
export function addCoverageLine(acc: Map<string, Record<keyof HealthCoverageSummary, number[]>>, line: string, keep: Set<string>) {
    const c = line.split('|');
    const key = `${c[0]}|${c[2]}`;
    if (!keep.has(key)) return;
    const group = coverageGroup(String(c[13] ?? ''));
    if (!group) return;
    const pct = num(group === 'consultas' || group === 'laboratorio' || group === 'imagenes' ? c[3] : c[8]);
    if (pct === null || pct < 0 || pct > 100) return;
    let entry = acc.get(key);
    if (!entry) {
        entry = { consultas: [], laboratorio: [], imagenes: [], hospitalizacion: [], cirugia: [] };
        acc.set(key, entry);
    }
    entry[group].push(pct);
}

export function median(values: number[]): number | null {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export function summarizeCoverage(entry: Record<keyof HealthCoverageSummary, number[]>): HealthCoverageSummary {
    return {
        consultas: median(entry.consultas),
        laboratorio: median(entry.laboratorio),
        imagenes: median(entry.imagenes),
        hospitalizacion: median(entry.hospitalizacion),
        cirugia: median(entry.cirugia),
    };
}

/**
 * Datos comprimidos del único archivo de un ZIP. Devuelve el método (8 =
 * deflate, 0 = sin comprimir) y desde dónde empiezan los datos.
 */
export function zipEntryStart(zip: Uint8Array): { method: number; offset: number } {
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    if (view.getUint32(0, true) !== 0x04034b50) throw new Error('El archivo descargado no es un ZIP.');
    const method = view.getUint16(8, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    return { method, offset: 30 + nameLength + extraLength };
}
