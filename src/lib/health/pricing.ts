import type {
    HealthAdvisorInput, HealthBeneficiary, HealthFonasaInsuranceScenario, HealthFonasaQuote, HealthPlan, HealthPlanQuote, HealthUsageProfile,
} from '@/lib/types';
import { hasSamePublishedCoverageBasis, publishedPercentage } from './coverageComparison';
import { LEGAL_RATE, MINIMUM_WAGE_CLP, SUPPLEMENTARY_REFERENCE, TAXABLE_CAP_UF, TFU_BRACKETS, isapreInfo } from './rules';

/**
 * Motor del asesor de salud. Funciones puras: precio de un plan para una
 * familia, 7% legal, tramo de Fonasa y elección de alternativas.
 */

export function tfuFactor(beneficiary: HealthBeneficiary): number {
    const age = Math.max(0, Math.floor(beneficiary.age));
    const bracket = [...TFU_BRACKETS].reverse().find(item => age >= item.from) ?? TFU_BRACKETS[0];
    return beneficiary.role === 'cotizante' ? bracket.cotizante : bracket.carga;
}

export function familyFactor(beneficiaries: HealthBeneficiary[]): number {
    // Circular IF/N° 512: the base-price component is suspended for dependents under two.
    // The GES premium is calculated separately for every beneficiary.
    return Math.round(beneficiaries.reduce((sum, item) => sum + (item.role === 'carga' && item.age < 2 ? 0 : tfuFactor(item)), 0) * 1000) / 1000;
}

/** 7% de la renta imponible, con el tope imponible. */
export function legalContributionClp(taxableIncome: number, ufValue: number): number {
    const capped = Math.min(Math.max(0, taxableIncome), TAXABLE_CAP_UF * ufValue);
    return Math.round(capped * LEGAL_RATE);
}

/**
 * Precio mensual en UF: precio base × suma de factores + prima GES por
 * beneficiario. Un plan en pesos se pasa a UF; un plan «al 7%» cuesta el 7%.
 * La CAEC no se suma: depende del contrato (se advierte en el resultado).
 */
export function planMonthlyUf(plan: Pick<HealthPlan, 'priceUnit' | 'basePrice' | 'isapreCode'>, beneficiaries: HealthBeneficiary[], ufValue: number, taxableIncome: number): { totalUf: number; gesUf: number } {
    const ges = (isapreInfo(plan.isapreCode)?.gesUf ?? 0) * beneficiaries.length;
    if (plan.priceUnit === '7%') {
        return { totalUf: round(legalContributionClp(taxableIncome, ufValue) / ufValue, 3), gesUf: 0 };
    }
    const base = plan.priceUnit === 'Pesos' ? plan.basePrice / ufValue : plan.basePrice;
    return { totalUf: round(base * familyFactor(beneficiaries) + ges, 3), gesUf: round(ges, 3) };
}

/**
 * Tramo de Fonasa por renta imponible y cargas (Ley 18.469): A sin ingresos,
 * B hasta el ingreso mínimo, C hasta 1,46 ingresos mínimos y D sobre eso.
 * Con 3 o más cargas, C pasa a B y D pasa a C.
 */
export function fonasaTramo(taxableIncome: number, dependents: number): HealthFonasaQuote['tramo'] {
    if (taxableIncome <= 0) return 'A';
    if (taxableIncome <= MINIMUM_WAGE_CLP) return 'B';
    const many = dependents >= 3;
    if (taxableIncome <= MINIMUM_WAGE_CLP * 1.46) return many ? 'B' : 'C';
    return many ? 'C' : 'D';
}

export function fonasaQuote(taxableIncome: number, dependents: number, ufValue: number): HealthFonasaQuote {
    const tramo = fonasaTramo(taxableIncome, dependents);
    const notes = [
        'Pagas solo el 7%, sin importar cuántas cargas tengas.',
        'En la red pública (hospitales y consultorios) el copago es cero para todos los tramos.',
        tramo === 'A'
            ? 'El tramo A no puede atenderse en libre elección (clínicas en convenio con bono).'
            : 'En libre elección compras bonos para clínicas y médicos en convenio; la cobertura depende del nivel que elija el prestador.',
    ];
    return { tramo, monthlyClp: legalContributionClp(taxableIncome, ufValue), notes };
}

/**
 * Fonasa más un seguro: complementario (reembolsa 60-80% del copago en libre
 * elección) o catastrófico (solo eventos grandes, con deducible alto). Con la
 * prima cotizada por la persona, un solo valor; sin ella, el rango de mercado.
 */
export function fonasaInsuranceScenarios(input: HealthAdvisorInput, ufValue: number): HealthFonasaInsuranceScenario[] {
    const fonasaClp = legalContributionClp(input.taxableIncome, ufValue);
    const adults = input.beneficiaries.filter(item => item.age >= 18).length;
    const children = input.beneficiaries.length - adults;
    const range = (kind: keyof typeof SUPPLEMENTARY_REFERENCE): [number, number] => {
        const ref = SUPPLEMENTARY_REFERENCE[kind];
        return [0, 1].map(i => round(adults * ref.adultUf[i] + children * ref.childUf[i], 2)) as [number, number];
    };
    const toClp = (premium: [number, number]): [number, number] => premium.map(uf => fonasaClp + Math.round(uf * ufValue)) as [number, number];
    const quotedPremium = input.supplementaryPremiumUf && input.supplementaryPremiumUf > 0 ? round(input.supplementaryPremiumUf, 3) : null;
    const complementary: [number, number] = quotedPremium !== null ? [quotedPremium, quotedPremium] : range('complementario');
    const catastrophic = range('catastrofico');
    return [
        {
            kind: 'complementario', premiumUf: complementary, totalClp: toClp(complementary), quoted: quotedPremium !== null,
            notes: [
                'Puede reembolsar parte del copago después del bono Fonasa. El porcentaje, la red, los topes y el deducible dependen de la póliza.',
                'Sirve si te atiendes en clínicas o médicos en convenio Fonasa (libre elección). Pide la póliza y revisa su código POL en la CMF.',
                'Pide declaración de salud: lo que declares como preexistente puede quedar fuera.',
            ],
        },
        {
            kind: 'catastrofico', premiumUf: catastrophic, totalClp: toClp(catastrophic), quoted: false,
            notes: [
                'Cubre hospitalizaciones y enfermedades graves sobre un deducible alto (decenas de UF por evento). No cubre consultas ni exámenes.',
                'Para quien se atiende poco pero quiere protegerse de una cuenta grande.',
            ],
        },
    ];
}

const DEFAULT_USAGE: HealthUsageProfile = { consultas: 2, examenes: 2, hospitalizacion: 1 };

const mean = (...values: (number | null | undefined)[]) => {
    const known = values.filter((value): value is number => typeof value === 'number');
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};

/**
 * El archivo «Cobertura Planes» de la Superintendencia informa la cobertura de
 * libre elección. En un plan de libre elección es su cobertura; en uno con red
 * preferente o cerrado es lo que cubre FUERA de su red (en un cerrado, casi
 * nada). Dentro de la red vale la bonificación genérica del archivo de planes.
 */
export function coverageInNetwork(plan: Pick<HealthPlan, 'careMode' | 'coverage' | 'ambulatoryPct' | 'hospitalPct'>): Pick<HealthPlan, 'coverage' | 'ambulatoryPct' | 'hospitalPct'> {
    return plan.careMode === 'libre_eleccion' ? plan : { coverage: null, ambulatoryPct: plan.ambulatoryPct, hospitalPct: plan.hospitalPct };
}

/** Cobertura hospitalaria fuera de la red (solo planes con red preferente o cerrados). */
export function outsideNetworkHospitalPct(plan: Pick<HealthPlan, 'careMode' | 'coverage'>): number | null {
    if (plan.careMode === 'libre_eleccion') return null;
    const value = mean(plan.coverage?.hospitalizacion, plan.coverage?.cirugia);
    return value === null ? null : Math.round(value);
}

/** Cobertura hospitalaria donde la persona normalmente se atiende (en la red si la hay). */
export function networkHospitalPct(plan: Pick<HealthPlan, 'careMode' | 'coverage' | 'hospitalPct'>): number | null {
    if (plan.careMode !== 'libre_eleccion') return plan.hospitalPct;
    const value = mean(plan.coverage?.hospitalizacion, plan.coverage?.cirugia);
    return value === null ? plan.hospitalPct : Math.round(value);
}

type CoverageInputs = Pick<HealthPlan, 'coverage' | 'ambulatoryPct' | 'hospitalPct'> & Partial<Pick<HealthPlan, 'careMode'>>;

function coverageDimensions(source: CoverageInputs): [number | null, number | null, number | null] {
    const c = !source.careMode || source.careMode === 'libre_eleccion' ? source.coverage : null;
    return [
        publishedPercentage(c?.consultas) ?? publishedPercentage(source.ambulatoryPct),
        mean(publishedPercentage(c?.laboratorio), publishedPercentage(c?.imagenes)) ?? publishedPercentage(source.ambulatoryPct),
        mean(publishedPercentage(c?.hospitalizacion), publishedPercentage(c?.cirugia)) ?? publishedPercentage(source.hospitalPct),
    ];
}

/** No rank if any dimension requested by the user lacks a published figure. */
export function coverageScore(source: CoverageInputs, usage: HealthUsageProfile = DEFAULT_USAGE): number | null {
    const weights = [usage.consultas, usage.examenes, usage.hospitalizacion];
    const dimensions = coverageDimensions(source);
    let weight = 0;
    let total = 0;
    for (let i = 0; i < weights.length; i++) {
        if (weights[i] <= 0) continue;
        const value = dimensions[i];
        if (value === null) return null;
        weight += weights[i];
        total += value * weights[i];
    }
    return weight > 0 ? Math.round(total / weight) : null;
}

/** Compares published percentages, not individual benefits, caps or provider networks. */
export function hasComparableCoverage(candidate: HealthPlanQuote, current: HealthPlanQuote, usage: HealthUsageProfile = DEFAULT_USAGE): boolean {
    if (!hasSamePublishedCoverageBasis(current.plan, candidate.plan)) return false;
    const candidateCoverage = coverageDimensions(candidate.plan);
    const currentCoverage = coverageDimensions(current.plan);
    const weights = [usage.consultas, usage.examenes, usage.hospitalizacion];
    return weights.some(weight => weight > 0) && weights.every((weight, i) => {
        const value = candidateCoverage[i];
        const reference = currentCoverage[i];
        return weight <= 0 || (value !== null && reference !== null && value >= reference - 2);
    });
}

function fold(value: string): string {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** Planes de catálogo según región y filtros. El texto se busca en el nombre, no en una red verificada. */
export function eligiblePlans(plans: HealthPlan[], input: HealthAdvisorInput): HealthPlan[] {
    const network = input.preferredNetwork ? fold(input.preferredNetwork).trim() : '';
    return plans.filter(plan => plan.selling
        && plan.priceUnit === 'UF'
        && (!plan.regions.length || plan.regions.includes(input.region))
        && (!input.careModes?.length || input.careModes.includes(plan.careMode))
        && (!input.needsBirthCoverage || !plan.restrictsBirth)
        && (!network || fold(plan.name).includes(network))
        && Boolean(isapreInfo(plan.isapreCode)?.open));
}

export function quotePlan(plan: HealthPlan, input: HealthAdvisorInput, ufValue: number, legalClp: number): HealthPlanQuote {
    const { totalUf, gesUf } = planMonthlyUf(plan, input.beneficiaries, ufValue, input.taxableIncome);
    const monthlyClp = Math.round(totalUf * ufValue);
    const warnings: string[] = [];
    if (plan.restrictsBirth) warnings.push('Cobertura reducida para el parto.');
    if (plan.restrictedServices.length) warnings.push(`Cobertura restringida en: ${plan.restrictedServices.join(', ')}.`);
    const outside = outsideNetworkHospitalPct(plan);
    if (plan.careMode === 'cerrado') warnings.push('Plan cerrado: solo cubre en su red de prestadores.');
    else if (plan.careMode === 'preferente' && outside !== null) warnings.push(`Fuera de su red, la hospitalización se cubre al ${outside}%.`);
    if (plan.annualCapUf !== null && plan.annualCapUf < 1000) warnings.push(`Tope anual bajo: ${plan.annualCapUf.toLocaleString('es-CL')} UF por beneficiario.`);
    return {
        plan, monthlyUf: totalUf, monthlyClp, gesUf,
        outOfPocketClp: Math.max(0, monthlyClp - legalClp),
        coverageScore: coverageScore(plan, input.usage),
        outsideNetworkPct: outside,
        reasons: [], warnings,
    };
}

const money = (value: number) => `$${Math.round(value).toLocaleString('es-CL')}`;

/**
 * Hasta tres alternativas distintas, cada una con su razón:
 * - ahorro: la de menor precio con indicadores publicados en la misma modalidad y período;
 * - equilibrio: la mejor cobertura por peso pagado;
 * - más cobertura: la que más cubre sin subir más de 30% (o de 2 UF sin plan actual).
 * Sin plan actual, la referencia es el 7% legal.
 */
export function pickAlternatives(quotes: HealthPlanQuote[], current: HealthPlanQuote | null, legalClp: number, ufValue: number, usage: HealthUsageProfile = DEFAULT_USAGE, reportedClp: number | null = null): HealthPlanQuote[] {
    const referencePrice = current?.monthlyClp ?? reportedClp ?? legalClp;
    const referenceScore = current?.coverageScore ?? null;
    const scored = quotes.filter(quote => quote.coverageScore !== null
        && !(current && quote.plan.isapreCode === current.plan.isapreCode && quote.plan.code === current.plan.code));
    const picked: HealthPlanQuote[] = [];
    const take = (quote: HealthPlanQuote | undefined, reason: string) => {
        if (!quote || picked.some(item => item.plan.isapreCode === quote.plan.isapreCode && item.plan.code === quote.plan.code)) return;
        picked.push({ ...quote, reasons: [reason, ...quote.reasons] });
    };

    const similar = scored.filter(quote => !current || hasComparableCoverage(quote, current, usage))
        .sort((a, b) => a.monthlyClp - b.monthlyClp);
    const cheapest = similar[0];
    if (cheapest && cheapest.monthlyClp < referencePrice) {
        const saving = referencePrice - cheapest.monthlyClp;
        take(cheapest, current
            ? `En catálogo, ${money(saving)} menos al mes, en la misma modalidad y período de catálogo. Eso no confirma la misma red, prestaciones ni copagos.`
            : reportedClp !== null
                ? `El precio estimado es ${money(saving)} menor al mes que el monto que ingresaste. Sin tu plan identificado no podemos comparar redes ni cobertura.`
                : 'El precio estimado de catálogo está bajo la referencia del 7%. La isapre confirma el mínimo contractual; no implica un excedente.');
    } else if (cheapest) {
        take(cheapest, current ? 'El menor precio estimado entre las opciones de modalidad y período comparables que pasaron el filtro de porcentajes publicados.' : 'El menor precio estimado entre las opciones con datos de cobertura para tus filtros.');
    }

    const value = [...scored].sort((a, b) => (b.coverageScore ?? 0) / b.monthlyClp - (a.coverageScore ?? 0) / a.monthlyClp)[0];
    take(value, 'Opción para explorar por precio y porcentajes publicados. No es una recomendación de cambio.');

    const ceiling = current || reportedClp !== null ? referencePrice * 1.3 : legalClp + 2 * ufValue;
    const best = scored.filter(quote => quote.monthlyClp <= ceiling)
        .sort((a, b) => (b.coverageScore ?? 0) - (a.coverageScore ?? 0) || a.monthlyClp - b.monthlyClp)[0];
    if (best && (referenceScore === null || (best.coverageScore ?? 0) > referenceScore)) {
        const diff = best.monthlyClp - referencePrice;
        take(best, `Porcentajes publicados altos para los usos seleccionados. Precio estimado: ${diff >= 0 ? `${money(diff)} más` : `${money(-diff)} menos`} al mes que la referencia.`);
    }
    return picked.slice(0, 3);
}

function round(value: number, digits: number): number {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
}
