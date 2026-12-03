// ─── Asesor de salud: isapres y Fonasa ──────────────────────────────────────

export type HealthCareMode = 'libre_eleccion' | 'preferente' | 'cerrado';

/** Mediana de cobertura (%) por tipo de prestación, del archivo «Cobertura Planes». */
export interface HealthCoverageSummary {
    consultas: number | null;
    laboratorio: number | null;
    imagenes: number | null;
    hospitalizacion: number | null;
    cirugia: number | null;
}

/** Un plan de isapre, tal como lo publica la Superintendencia de Salud. */
export interface HealthPlan {
    isapreCode: number;
    isapreName: string;
    code: string;
    name: string;
    selling: boolean;
    careMode: HealthCareMode;
    /** Regiones donde se vende: 1-16, con 13 = Metropolitana. */
    regions: number[];
    priceUnit: 'UF' | 'Pesos' | '7%' | 'Otra';
    /** Precio base final (después de la adecuación), en la unidad del plan. */
    basePrice: number;
    ambulatoryPct: number | null;
    hospitalPct: number | null;
    annualCapUf: number | null;
    restrictsBirth: boolean;
    restrictedServices: string[];
    coverage: HealthCoverageSummary | null;
    lastAdjustment: string | null;
    members: number;
    period: string;
}

export type HealthBeneficiaryRole = 'cotizante' | 'carga';

export interface HealthBeneficiary {
    age: number;
    role: HealthBeneficiaryRole;
}

/** Cuánto usa la familia cada tipo de atención. Sin diagnósticos. */
export interface HealthUsageProfile {
    consultas: number;
    examenes: number;
    hospitalizacion: number;
}

export interface HealthAdvisorInput {
    beneficiaries: HealthBeneficiary[];
    /** Renta imponible mensual en pesos. */
    taxableIncome: number;
    region: number;
    usage?: HealthUsageProfile;
    /** Texto de clínica o red a preferir (se busca en el nombre del plan). */
    preferredNetwork?: string;
    careModes?: HealthCareMode[];
    needsBirthCoverage?: boolean;
    currentPlan?: { isapreCode: number; code: string } | null;
    /** Lo que paga hoy en UF, si lo sabe (de la cartola): manda sobre el cálculo. */
    currentMonthlyUf?: number | null;
    /** Prima mensual total de un seguro complementario cotizado, en UF, si la tiene. */
    supplementaryPremiumUf?: number | null;
}

/** Fonasa más un seguro complementario (reembolsa parte del copago de libre elección). */
export interface HealthFonasaInsuranceScenario {
    kind: 'complementario' | 'catastrofico';
    premiumUf: [number, number];
    totalClp: [number, number];
    /** true: la prima la ingresó la persona; false: rango referencial de mercado. */
    quoted: boolean;
    notes: string[];
}

export interface HealthPlanQuote {
    plan: HealthPlan;
    monthlyUf: number;
    monthlyClp: number;
    gesUf: number;
    /** Lo que pagaría sobre el 7% legal. Negativo: excedente. */
    outOfPocketClp: number;
    /** Cobertura (en la red del plan, si la tiene) ponderada por el uso. */
    coverageScore: number | null;
    /** Cobertura hospitalaria fuera de la red: solo planes con red preferente o cerrados. */
    outsideNetworkPct: number | null;
    reasons: string[];
    warnings: string[];
}

export interface HealthFonasaQuote {
    tramo: 'A' | 'B' | 'C' | 'D';
    monthlyClp: number;
    notes: string[];
}

export interface HealthAdvice {
    ufValue: number;
    ufDate: string;
    legalContributionClp: number;
    current: HealthPlanQuote | null;
    currentReportedMonthlyClp?: number | null;
    currentPlanNotFound?: boolean;
    alternatives: HealthPlanQuote[];
    fonasa: HealthFonasaQuote;
    fonasaWithInsurance: HealthFonasaInsuranceScenario[];
    /** Conclusión en una frase: qué conviene y por cuánto. */
    verdict: string;
    dataPeriod: string | null;
    sources: { label: string; url: string }[];
    disclaimer: string;
}

/** Filtros para listar planes en venta, como un comparador. */
export interface HealthPlanFilters {
    isapreCode?: number;
    maxMonthlyClp?: number;
    minHospitalPct?: number;
    sort?: 'precio' | 'cobertura';
    limit?: number;
}

export interface HealthPlanListing {
    ufValue: number;
    legalContributionClp: number;
    /** Planes que cumplen los filtros (antes de cortar por `limit`). */
    total: number;
    plans: HealthPlanQuote[];
    dataPeriod: string | null;
}

export interface HealthPlanSearchResult {
    isapreCode: number;
    isapreName: string;
    code: string;
    name: string;
    selling: boolean;
    basePrice: number;
    priceUnit: string;
}

export type HealthCurrentSituation = 'isapre' | 'fonasa' | 'none';
export type HealthAnnualScenario = 'low' | 'higher';

export type HealthCoverageComparisonBlock = 'unidentified' | 'different_mode' | 'different_period';

export interface HealthPublishedCoverageDelta {
    current: number;
    candidate: number;
    points: number;
}

export type HealthPublishedCoverageComparison =
    | { status: HealthCoverageComparisonBlock }
    | { status: 'same_basis'; ambulatory: HealthPublishedCoverageDelta | null; hospital: HealthPublishedCoverageDelta | null };

export type HealthClinicId = 'bupa-santiago' | 'redsalud-santiago' | 'indisa-providencia';
export type HealthClinicSelection = HealthClinicId | 'other' | '';

export interface HealthClinicCoverageEvidence {
    clinicId: HealthClinicId;
    isapreCode: number;
    planCode: string;
    planName: string;
    catalogPeriod: string;
    careMode: HealthCareMode;
    hospitalAndMajorOutpatientPct: number | null;
    outpatientPct: number | null;
    sourceUrl: string;
    sourcePage: number;
    reviewedOn: string;
}
