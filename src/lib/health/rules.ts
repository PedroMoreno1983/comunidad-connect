/**
 * Reglas y valores legales del sistema de salud chileno que usa el asesor.
 * Cada valor lleva su fuente. Cuando cambien (cada año cambian el tope
 * imponible, el ingreso mínimo y la prima GES), se actualizan aquí y en la
 * prueba tests/unit/health-advisor.test.ts.
 */

/**
 * Tabla de Factores Única (Circular IF/N° 343, 11-12-2019, vigente desde el
 * 01-04-2020; obligatoria para todos los contratos desde la Ley 21.674).
 * Sin distinción por sexo. Desde: edad mínima del tramo, en años cumplidos.
 */
export const TFU_BRACKETS: readonly { from: number; cotizante: number; carga: number }[] = [
    { from: 0, cotizante: 0.6, carga: 0.6 },
    { from: 20, cotizante: 0.9, carga: 0.7 },
    { from: 25, cotizante: 1.0, carga: 0.7 },
    { from: 35, cotizante: 1.3, carga: 0.9 },
    { from: 45, cotizante: 1.4, carga: 1.0 },
    { from: 55, cotizante: 2.0, carga: 1.4 },
    { from: 65, cotizante: 2.4, carga: 2.2 },
];

export interface IsapreInfo {
    code: number;
    name: string;
    /** Prima GES mensual por beneficiario, en UF. */
    gesUf: number;
    open: boolean;
    website: string;
}

/**
 * Isapres (registro de la Superintendencia de Salud) y prima GES verificada
 * por beneficiario: Resolución Exenta 1.541 de la Superintendencia, Diario
 * Oficial del 29-12-2025, vigente desde enero de 2026.
 */
export const ISAPRES: readonly IsapreInfo[] = [
    { code: 99, name: 'Banmédica', gesUf: 0.778, open: true, website: 'https://www.banmedica.cl' },
    { code: 67, name: 'Colmena', gesUf: 1.036, open: true, website: 'https://www.colmena.cl' },
    { code: 107, name: 'Consalud', gesUf: 0.731, open: true, website: 'https://www.consalud.cl' },
    { code: 78, name: 'Cruz Blanca', gesUf: 0.971, open: true, website: 'https://www.cruzblanca.cl' },
    { code: 108, name: 'Esencial', gesUf: 0.910, open: true, website: 'https://www.somosesencial.cl' },
    { code: 81, name: 'Nueva Masvida', gesUf: 0.854, open: true, website: 'https://www.nuevamasvida.cl' },
    { code: 80, name: 'Vida Tres', gesUf: 0.712, open: true, website: 'https://www.vidatres.cl' },
    { code: 63, name: 'Isalud', gesUf: 1.126, open: false, website: 'https://www.isapredecodelco.cl' },
    { code: 76, name: 'Fundación', gesUf: 0.785, open: false, website: 'https://www.isaprefundacion.cl' },
    { code: 94, name: 'Cruz del Norte', gesUf: 0, open: false, website: 'https://www.isaprecruzdelnorte.cl' },
];

export function isapreInfo(code: number): IsapreInfo | undefined {
    return ISAPRES.find(isapre => isapre.code === code);
}

/** «banmedica», «Isapre Cruz Blanca S.A.» → código de la Superintendencia. */
export function isapreCodeFromName(name: unknown): number | undefined {
    const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const text = fold(String(name ?? '')).replace(/^isapre/, '');
    if (text.length < 3) return undefined;
    return ISAPRES.find(isapre => text.includes(fold(isapre.name)) || fold(isapre.name).startsWith(text))?.code;
}

/**
 * Tope general del alza del precio base en la adecuación 2026. Cada isapre
 * puede tener uno menor. El texto de `adecuacion` en knowledge.ts cita el mismo 3,5 %.
 */
export const ADEQUACY_CAP_RATE_2026 = 0.035;

/** Tope imponible de salud 2026: 90 UF, cotización máxima 6,3 UF (desde la remuneración de febrero de 2026). */
export const TAXABLE_CAP_UF = 90;
export const LEGAL_RATE = 0.07;

/** Ingreso mínimo mensual (18 a 65 años): $553.553 desde el 01-05-2026, Ley 21.830. */
export const MINIMUM_WAGE_CLP = 553_553;

/** UF de respaldo si no responde la fuente del día. Se muestra con su fecha. */
export const FALLBACK_UF = { value: 41_446.78, date: '2026-12-01' } as const;

/**
 * Rango referencial de prima mensual por persona de seguros complementarios
 * para Fonasa (no hay datos abiertos de precios: cada aseguradora cotiza por
 * edad). Comparativos de mercado 2026 (isapreofonasa.cl, segurosbupa.cl).
 * Se muestran siempre como rango y se reemplazan por la prima que la persona
 * cotice.
 */
export const SUPPLEMENTARY_REFERENCE = {
    complementario: { adultUf: [0.95, 2.2] as [number, number], childUf: [0.43, 0.95] as [number, number] },
    catastrofico: { adultUf: [0.45, 1.1] as [number, number], childUf: [0.3, 0.6] as [number, number] },
} as const;

/** Qué significa cada modalidad, en una frase, para mostrar junto a cada plan. */
export const CARE_MODE_INFO: Record<'libre_eleccion' | 'preferente' | 'cerrado', { label: string; note: string }> = {
    libre_eleccion: { label: 'Libre elección', note: 'Te atiendes donde quieras; bonifica según el arancel del plan.' },
    preferente: { label: 'Red preferente', note: 'Más cobertura en su red de convenio; fuera de ella también cubre, pero menos.' },
    cerrado: { label: 'Plan cerrado', note: 'Solo cubre en su red; fuera de ella no hay cobertura, salvo urgencias vitales y GES.' },
};

export const HEALTH_SOURCES = [
    { label: 'Planes y coberturas: datos abiertos de la Superintendencia de Salud', url: 'https://www.superdesalud.gob.cl/tax-biblioteca-digital/datos-abiertos-de-isapres-6988/' },
    { label: 'Tabla de Factores Única: Circular IF/N° 343', url: 'https://www.superdesalud.gob.cl/normativa/circular-if-n-343' },
    { label: 'Cargas menores de dos años: Circular IF/N° 512', url: 'https://www.superdesalud.gob.cl/app/uploads/2025/10/circular-if-n-512-2025.pdf#page=7' },
    { label: 'Precio mínimo en nuevos contratos: Circular IF/N° 499', url: 'https://www.superdesalud.gob.cl/app/uploads/2025/03/circular-if_n499-con-re.pdf#page=6' },
    { label: 'Prima GES 2026: Resolución Exenta 1.541 (Diario Oficial, 29-12-2025)', url: 'https://www.superdesalud.gob.cl/app/uploads/2025/12/primas-ges-90-1.pdf' },
    { label: 'Tramos y cobertura de Fonasa', url: 'https://www.fonasa.gob.cl' },
] as const;

export const HEALTH_DISCLAIMER = 'Información para comparar, calculada con datos públicos. No es asesoría de un agente de ventas ni de un corredor. '
    + 'La isapre confirma la red, los topes, el precio final y los cargos adicionales (CAEC, primas u otros beneficios). '
    + 'El 7% del mes es referencial: el mínimo para contratos nuevos se calcula con el promedio de los últimos seis meses. '
    + 'Las condiciones de cobertura pueden variar según el contrato y la declaración de salud.';
