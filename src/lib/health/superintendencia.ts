import { normalizeHealthPlanName } from './catalogText';
import type { HealthBenefitKey, HealthCareMode, HealthCoverageSummary, HealthPlanBenefit, HealthPlanBenefits } from '../types/health';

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

/** «Arancel Isapre»: un archivo por año con el valor de cada prestación en cada arancel. */
export function arancelZipUrl(year: string): string {
    return `${DATA_BASE_URL}/Arancel%20Isapre/${year}/Arancel_Isapre_${year}.zip`;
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

/**
 * Porcentaje de un lado (ambulatorio u hospitalario) de una línea de coberturas.
 * Algunas isapres informan cada lado en su propia línea, con el otro en 0 % y
 * «Sin Tope»: esa línea es del otro lado y no dice que la prestación no se cubra.
 */
function sidePct(c: string[], side: 'ambulatorio' | 'hospitalario'): number | null {
    const [pctIndex, otherIndex, otherCapIndex] = side === 'ambulatorio' ? [3, 8, 9] : [8, 3, 4];
    const pct = num(c[pctIndex]);
    if (pct === null || pct < 0 || pct > 100) return null;
    const other = num(c[otherIndex]);
    const capField = side === 'ambulatorio' ? c[4] : c[9];
    if (pct === 0 && capField?.trim() === 'Sin Tope' && other !== null && other > 0 && c[otherCapIndex]?.trim() === 'Con Tope') return null;
    return pct;
}

/** Acumula una línea de coberturas: ambulatoria para consultas y exámenes, hospitalaria para el resto. */
export function addCoverageLine(acc: Map<string, Record<keyof HealthCoverageSummary, number[]>>, line: string, keep: Set<string>) {
    const c = line.split('|');
    const key = `${c[0]}|${c[2]}`;
    if (!keep.has(key)) return;
    const group = coverageGroup(String(c[13] ?? ''));
    if (!group) return;
    const pct = sidePct(c, group === 'consultas' || group === 'laboratorio' || group === 'imagenes' ? 'ambulatorio' : 'hospitalario');
    if (pct === null) return;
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
 * Prestaciones frecuentes, por su código del arancel (el mismo de Fonasa), y el
 * lado del plan que las bonifica. En parto y cirugías el arancel es el de los
 * honorarios médicos, no la cuenta completa de la clínica.
 */
export const HEALTH_BENEFIT_PRESTACIONES: Record<HealthBenefitKey, { code: string; side: 'ambulatorio' | 'hospitalario' }> = {
    consulta_general: { code: '0101001', side: 'ambulatorio' },
    hemograma: { code: '0301045', side: 'ambulatorio' },
    perfil_lipidico: { code: '0302034', side: 'ambulatorio' },
    ecografia_abdominal: { code: '0404003', side: 'ambulatorio' },
    mamografia: { code: '0401010', side: 'ambulatorio' },
    papanicolau: { code: '0801001', side: 'ambulatorio' },
    parto: { code: '2004003', side: 'hospitalario' },
    cesarea: { code: '2004006', side: 'hospitalario' },
    colecistectomia: { code: '1802081', side: 'hospitalario' },
};

const BENEFIT_BY_CODE = new Map(Object.entries(HEALTH_BENEFIT_PRESTACIONES).map(([key, item]) => [item.code, key as HealthBenefitKey]));
export const HEALTH_BENEFIT_CODES = new Set(BENEFIT_BY_CODE.keys());

/** Valor de una prestación en un arancel: «isapre|arancel|código» → valor y unidad. */
export type ArancelValues = Map<string, { unit: 'UF' | 'CLP'; value: number; validFrom: string }>;

/** Guarda una línea del archivo de aranceles si es de una prestación frecuente. Queda la versión más reciente. */
export function addArancelLine(acc: ArancelValues, line: string) {
    const c = line.split('|');
    if (c.length < 13 || !HEALTH_BENEFIT_CODES.has(c[5]?.trim())) return;
    const isapre = num(c[0]);
    const value = num(c[12]);
    const id = c[3]?.trim();
    const unitText = c[4]?.trim().replace(/\./g, '').toUpperCase();
    const unit = unitText === 'UF' ? 'UF' : unitText === 'PESOS' || unitText === '$' ? 'CLP' : null;
    if (!isapre || !id || !unit || value === null || value <= 0) return;
    const key = `${isapre}|${id}|${c[5].trim()}`;
    const validFrom = c[2]?.trim() ?? '';
    const previous = acc.get(key);
    if (!previous || validFrom >= previous.validFrom) acc.set(key, { unit, value, validFrom });
}

/** Arancel de referencia de un plan (campo 25 del archivo de planes): «isapre|plan» → nombre del arancel. */
export function planArancel(line: string): { key: string; isapreCode: number; arancelId: string } | null {
    const c = line.split('|');
    const isapreCode = num(c[1]);
    const arancelId = c[24]?.trim();
    if (!isapreCode || !arancelId || !c[2]?.trim()) return null;
    return { key: `${isapreCode}|${c[2].trim()}`, isapreCode, arancelId };
}

/**
 * Nombre del arancel tal como aparece en el archivo de aranceles. Si el plan
 * lo nombra distinto, como «ARANCEL NUEVA MASVIDA N°2 (EX MVPC#3 PESOS)», se
 * usa el nombre antiguo entre paréntesis, solo si coincide con un único arancel.
 */
export function resolveArancelId(isapreCode: number, arancelId: string, known: Set<string>): string | null {
    if (known.has(`${isapreCode}|${arancelId}`)) return arancelId;
    const former = arancelId.match(/\(EX\s+([^)]+)\)/i)?.[1]?.trim().toUpperCase();
    if (!former) return null;
    const matches = [...known].filter(key => key.startsWith(`${isapreCode}|`) && key.toUpperCase().endsWith(former));
    return matches.length === 1 ? matches[0].slice(String(isapreCode).length + 1) : null;
}

/** Porcentaje y tope de un lado tal como vienen en la línea de coberturas. */
export interface BenefitLine { pct: number; capped: boolean; pesos: number; uf: number; times: number }

/** Guarda el lado que corresponde de una línea de coberturas de una prestación frecuente. */
export function addBenefitLine(acc: Map<string, Partial<Record<HealthBenefitKey, BenefitLine>>>, line: string, keep: Set<string>) {
    const c = line.split('|');
    const benefit = BENEFIT_BY_CODE.get(String(c[13] ?? '').trim());
    if (!benefit) return;
    const key = `${c[0]}|${c[2]}`;
    if (!keep.has(key)) return;
    const side = HEALTH_BENEFIT_PRESTACIONES[benefit].side;
    const pct = sidePct(c, side);
    if (pct === null) return;
    const [capIndex, pesosIndex, ufIndex, timesIndex] = side === 'ambulatorio' ? [4, 5, 6, 7] : [9, 10, 11, 12];
    let entry = acc.get(key);
    if (!entry) { entry = {}; acc.set(key, entry); }
    if (entry[benefit]) return;
    entry[benefit] = {
        pct,
        capped: c[capIndex]?.trim() === 'Con Tope',
        pesos: Math.max(0, num(c[pesosIndex]) ?? 0),
        uf: Math.max(0, num(c[ufIndex]) ?? 0),
        times: Math.max(0, num(c[timesIndex]) ?? 0),
    };
}

/**
 * Bonificación de cada prestación con su tope en UF o pesos. Un tope en veces
 * arancel se multiplica por el valor de la prestación en el arancel del plan;
 * sin ese valor, el tope queda como desconocido.
 */
export function resolveBenefits(lines: Partial<Record<HealthBenefitKey, BenefitLine>>, arancel: { isapreCode: number; arancelId: string } | null, values: ArancelValues): HealthPlanBenefits {
    const result: HealthPlanBenefits = {};
    for (const [benefit, line] of Object.entries(lines) as [HealthBenefitKey, BenefitLine][]) {
        let cap: HealthPlanBenefit['cap'] = null;
        if (line.capped) {
            if (line.pesos > 0) cap = { unit: 'CLP', value: Math.round(line.pesos) };
            else if (line.uf > 0) cap = { unit: 'UF', value: line.uf };
            else if (line.times > 0 && arancel) {
                const price = values.get(`${arancel.isapreCode}|${arancel.arancelId}|${HEALTH_BENEFIT_PRESTACIONES[benefit].code}`);
                if (price) cap = price.unit === 'UF'
                    ? { unit: 'UF', value: Math.round(line.times * price.value * 10_000) / 10_000 }
                    : { unit: 'CLP', value: Math.round(line.times * price.value) };
            }
        }
        result[benefit] = { pct: line.pct, capped: line.capped, cap };
    }
    return result;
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
