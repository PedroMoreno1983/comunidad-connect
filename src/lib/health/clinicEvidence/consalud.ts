import type { HealthClinicCoverageEvidence, HealthClinicId } from '@/lib/types/health';

type Rates = readonly [hospital: number, ambulatory: number, scopeNote?: string];
type PlanSource = {
    code: string;
    name: string;
    source?: string;
    sourceSha256?: string;
    conditionsPage?: number;
    limits?: readonly string[];
    rates: Partial<Record<HealthClinicId, Rates>>;
};

const catalogPeriod = '202609';
const reviewedOn = '2026-12-03';
const sourcePage = 2;
const baseConditions = [
    'Equipo médico de convenio y bono en el prestador indicado. Aplica a las prestaciones cubiertas y dentro de la capacidad técnica del prestador.',
    'Habitación individual para la cobertura hospitalaria indicada en la ficha.',
];

const plans: PlanSource[] = [
    {
        code: '13-FCL3307-26', name: 'LIFE FOCUS 330 7 26',
        source: 'https://publicaproductos.consalud.cl/PKG_PLN_PLANES/Full/13-FCL3307-26#page=2',
        rates: { 'bupa-santiago': [90,70], 'redsalud-santiago': [90,70], 'indisa-providencia': [80,70] },
    },
    {
        code: '13-LF147-26', name: 'LIFE FULL 140 07 26',
        rates: { 'bupa-santiago': [90,70], 'redsalud-santiago': [100,70], 'indisa-providencia': [100,70] },
    },
    {
        code: '13-LF187-26', name: 'LIFE FULL 180 07 26',
        rates: { 'bupa-santiago': [90,80], 'redsalud-santiago': [100,80], 'indisa-providencia': [100,80] },
    },
    {
        code: "13-FCL177-26", name: "LIFE FOCUS 170 07 26",
        sourceSha256: "7832ac77636ba85afd0403eee137b83f73ca3601c03d54c9f72a0bc86b7cdf52", conditionsPage: 6,
        limits: [
            "Medicamentos hospitalarios: tope anual de 500 UF.",
            "Materiales e insumos clínicos hospitalarios: tope anual de 500 UF.",
            "Traslados médicos hospitalarios: tope anual de 5 UF.",
            "Fonoaudiología ambulatoria: tope anual de 6 UF.",
        ],
        rates: {
            "bupa-santiago": [70, 70],
            "redsalud-santiago": [70, 70],
            "redsalud-providencia": [70, 70],
            "redsalud-vitacura": [60, 60],
            "indisa-providencia": [60, 60],
            "indisa-maipu": [60, 60],
            "san-carlos": [50, 50],
            "santa-maria": [50, 50, "Nota A.3: incluye Centro Médico y Unidades de Toma de Muestras en la oferta ambulatoria; no se aplica a otras sedes por inferencia."],
        },
    },
    {
        code: "13-FCL267-26", name: "LIFE FOCUS 260 07 26",
        sourceSha256: "ef9de3d31c5bfb749f836ea45bc23c657acebfe60965649c137763616f622c9d", conditionsPage: 6,
        limits: [
            "Medicamentos hospitalarios: tope anual de 500 UF.",
            "Materiales e insumos clínicos hospitalarios: tope anual de 500 UF.",
            "Traslados médicos hospitalarios: tope anual de 5 UF.",
            "Fonoaudiología ambulatoria: tope anual de 8 UF.",
        ],
        rates: {
            "bupa-santiago": [70, 70],
            "redsalud-santiago": [100, 80],
            "redsalud-providencia": [70, 70],
            "redsalud-vitacura": [60, 70],
            "indisa-providencia": [60, 70],
            "indisa-maipu": [60, 70],
            "san-carlos": [60, 70],
            "santa-maria": [60, 70, "Nota A.3: incluye Centro Médico y Unidades de Toma de Muestras en la oferta ambulatoria; no se aplica a otras sedes por inferencia."],
        },
    },
    {
        code: "13-SF127-26", name: "SELECT FULL 120 07 26",
        sourceSha256: "aa814be122415dc0436eaaa310f41f147288ce8b7c12136687b8a73e69da0616", conditionsPage: 6,
        limits: [
            "Medicamentos hospitalarios: tope anual de 1.000 UF.",
            "Materiales e insumos clínicos hospitalarios: tope anual de 1.000 UF.",
            "Traslados médicos hospitalarios: tope anual de 10 UF.",
            "Fonoaudiología ambulatoria: tope anual de 10 UF.",
        ],
        rates: {
            "bupa-santiago": [100, 70],
            "redsalud-santiago": [100, 70],
            "redsalud-providencia": [100, 70],
            "redsalud-vitacura": [100, 70],
            "indisa-providencia": [100, 70],
            "indisa-maipu": [100, 70],
            "uandes": [80, 70],
            "san-carlos": [100, 70],
            "santa-maria": [90, 70, "Nota A.3: incluye Centro Médico y Unidades de Toma de Muestras en la oferta ambulatoria; no se aplica a otras sedes por inferencia."],
            "las-condes": [80, 70, "Nota A.3: la oferta ambulatoria incluye sus centros médicos Chicureo y Peñalolén; no son sedes hospitalarias verificadas."],
        },
    },
    {
        code: "13-SF267-26", name: "SELECT FULL 260 07 26",
        sourceSha256: "5c50f5f4cce74412f9adb4e16eb4eaf223b5a7a186a8e06f62403916ebfc2b1a", conditionsPage: 6,
        limits: [
            "Medicamentos hospitalarios: tope anual de 1.000 UF.",
            "Materiales e insumos clínicos hospitalarios: tope anual de 1.000 UF.",
            "Traslados médicos hospitalarios: tope anual de 10 UF.",
            "Fonoaudiología ambulatoria: tope anual de 10 UF.",
        ],
        rates: {
            "bupa-santiago": [100, 80],
            "redsalud-santiago": [100, 80],
            "redsalud-providencia": [100, 80],
            "redsalud-vitacura": [100, 80],
            "indisa-providencia": [100, 80],
            "indisa-maipu": [100, 80],
            "uandes": [100, 80],
            "san-carlos": [100, 80],
            "alemana-santiago": [80, 80, "Nota A.2: oferta hospitalaria incluye Vitacura y La Dehesa. Nota A.3: oferta ambulatoria incluye además centros médicos y unidades de toma de muestras."],
            "santa-maria": [100, 80, "Nota A.3: incluye Centro Médico y Unidades de Toma de Muestras en la oferta ambulatoria; no se aplica a otras sedes por inferencia."],
            "las-condes": [100, 80, "Nota A.3: la oferta ambulatoria incluye sus centros médicos Chicureo y Peñalolén; no son sedes hospitalarias verificadas."],
        },
    },
];

/** Curated exact plan+site records from the preferential columns of page 2. */
export const consaludClinicEvidence: readonly HealthClinicCoverageEvidence[] = plans.flatMap(plan =>
    (Object.entries(plan.rates) as [HealthClinicId, Rates][]).map(([clinicId, rates]) => {
        const sourceUrl = plan.source ?? `https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/${plan.code}-FULL.pdf#page=2`;
        return {
            clinicId, isapreCode: 107, planCode: plan.code, planName: plan.name, catalogPeriod, careMode: 'preferente',
            hospitalAndMajorOutpatientPct: rates[0], outpatientPct: rates[1],
            conditions: [...baseConditions, ...(rates[2] ? [rates[2]] : [])], limits: plan.limits,
            conditionsUrl: plan.conditionsPage ? sourceUrl.replace(/#page=\d+$/, `#page=${plan.conditionsPage}`) : undefined,
            sourceUrl, sourcePage, reviewedOn, sourceSha256: plan.sourceSha256,
        };
    }),
);
