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

/** Prestaciones frecuentes para las que se muestra cuánto devuelve cada plan. */
export type HealthBenefitKey =
    | 'consulta_general' | 'hemograma' | 'perfil_lipidico' | 'ecografia_abdominal' | 'mamografia' | 'papanicolau'
    | 'parto' | 'cesarea' | 'colecistectomia';

/**
 * Bonificación de libre elección de un plan para una prestación, del archivo
 * «Cobertura Planes». El tope se guarda en la unidad en que se puede pagar:
 * un tope «veces arancel» se convierte con el valor del arancel del plan
 * («Arancel Isapre»). capped sin cap: el plan tiene tope pero no se pudo calcular.
 */
export interface HealthPlanBenefit {
    pct: number;
    capped: boolean;
    cap: { unit: 'UF' | 'CLP'; value: number } | null;
}

export type HealthPlanBenefits = Partial<Record<HealthBenefitKey, HealthPlanBenefit>>;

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
    /** Cuánto devuelve por prestación frecuente (libre elección). null: sin datos cargados. */
    benefits?: HealthPlanBenefits | null;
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

export type HealthComparisonGoal = 'balanced' | 'save' | 'clinic' | 'coverage';

export interface HealthComparisonGoalResult {
    goal: Exclude<HealthComparisonGoal, 'balanced'>;
    total: number;
    status: 'matched' | 'empty' | 'no_price_baseline' | 'no_coverage_baseline';
    clinicId?: HealthClinicId;
}

export interface HealthAdvisorInput {
    beneficiaries: HealthBeneficiary[];
    goal?: HealthComparisonGoal;
    clinicId?: HealthClinicId;
    baselineSystem?: 'isapre' | 'fonasa' | 'none';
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
    /** Precio pactado ingresado en pesos, no estimado desde la ficha. */
    currentMonthlyClp?: number | null;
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

/** Aviso del hogar tras comparar. No recomienda contratar ni afirma la misma red. */
export interface HealthNotice {
    id: string;
    kind: 'age_factor' | 'adequacy' | 'better_plan';
    title: string;
    body: string;
    /** Ancla de HEALTH_TOPICS, si el aviso se apoya en una regla ya explicada. */
    topicId?: string;
}

export interface HealthAdvice {
    ufValue: number;
    ufDate: string;
    legalContributionClp: number;
    current: HealthPlanQuote | null;
    currentReportedMonthlyClp?: number | null;
    currentPlanNotFound?: boolean;
    alternatives: HealthPlanQuote[];
    goalResult?: HealthComparisonGoalResult;
    fonasa: HealthFonasaQuote;
    fonasaWithInsurance: HealthFonasaInsuranceScenario[];
    /** Conclusión en una frase: qué conviene y por cuánto. */
    verdict: string;
    /** Tramo de edad que se acerca, carta de adecuación y plan más barato con porcentajes parecidos. */
    notices: HealthNotice[];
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

export const HEALTH_CLINIC_BRANCHES = {
    'bupa-antofagasta': 'Clínica Bupa Antofagasta',
    'bio-bio': 'Clínica Bío Bío',
    'andes-concepcion': 'Clínica Andes Salud Concepción',
    'andes-chillan': 'Clínica Andes Salud Chillán',
    'los-leones': 'Clínica Los Leones',
    'los-carrera': 'Clínica Los Carrera',
    'hospital-vina': 'Hospital Clínico Viña del Mar',
    'ciudad-mar': 'Clínica Ciudad del Mar',
    'bupa-renaca': 'Clínica Bupa Reñaca',
    'redsalud-valparaiso': 'Clínica RedSalud Valparaíso',
    'interclinica-vina': 'Interclínica Viña del Mar',
    'alemana-temuco': 'Clínica Alemana de Temuco',
    'alemana-valdivia': 'Clínica Alemana de Valdivia',
    'alemana-osorno': 'Clínica Alemana de Osorno',
    'andes-puerto-montt': 'Clínica Andes Salud Puerto Montt',
    'sanatorio-aleman': 'Clínica Sanatorio Alemán',
    'mayor-temuco': 'Clínica RedSalud Mayor Temuco',
    'redsalud-rancagua': 'Clínica RedSalud Rancagua',
    'fusat': 'Hospital Clínico FUSAT',
    'isamedica': 'Clínica Isamédica',
    'lircay': 'Clínica Lircay',
    'achs-puerto-montt': 'Clínica Puerto Montt ACHS Salud',
    'puerto-varas': 'Clínica Puerto Varas',

    'bupa-santiago': 'Clínica Bupa Santiago',
    'redsalud-santiago': 'Clínica RedSalud Santiago',
    'redsalud-providencia': 'Clínica RedSalud Providencia',
    'redsalud-vitacura': 'Clínica RedSalud Vitacura',
    'indisa-providencia': 'Clínica Indisa Providencia',
    'indisa-maipu': 'Clínica Indisa Maipú',
    'uandes': 'Clínica Universidad de los Andes',
    'san-carlos': 'Clínica San Carlos de Apoquindo',
    'alemana-santiago': 'Clínica Alemana de Santiago',
    'santa-maria': 'Clínica Santa María',
    'las-condes': 'Clínica Las Condes',
    "davila-vespucio": "Clínica Dávila Vespucio",
    "davila": "Clínica Dávila",
    "hospital-universidad-chile": "Hospital Clínico de la Universidad de Chile",
    "cordillera": "Clínica Cordillera",
    "hospital-parroquial-san-bernardo": "Hospital Parroquial de San Bernardo",
    "hospital-profesor": "Clínica Hospital del Profesor",
    "hospital-clinico-uc": "Hospital Clínico UC",
} as const;
export type HealthClinicId = keyof typeof HEALTH_CLINIC_BRANCHES | `sede-${string}`;
export type HealthClinicSelection = HealthClinicId | 'other' | '';

export interface HealthClinicCoverageEvidence {
    externalCopy?: true;
    clinicId: HealthClinicId;
    isapreCode: number;
    planCode: string;
    planName: string;
    catalogPeriod: string;
    careMode: HealthCareMode;
    hospitalAndMajorOutpatientPct: number | null;
    /** Source names a rate for only some hospital services; never use as a comparable overall rate. */
    hospitalPartialPct?: number;
    outpatientPct: number | null;
    /** Some sources explicitly verify only inpatient care, not outpatient surgery. */
    hospitalOnly?: boolean;
    /** Any limitations common to the source group or specific to this site. */
    conditions?: readonly string[];
    /** Explicit limits with their units and scope, never extrapolated across services. */
    limits?: readonly string[];
    conditionsUrl?: string;
    sourceSha256?: string;
    sourceUrl: string;
    sourcePage: number;
    reviewedOn: string;
}
