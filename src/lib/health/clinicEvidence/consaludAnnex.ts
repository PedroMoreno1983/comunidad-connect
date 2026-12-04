import type { HealthClinicCoverageEvidence } from '@/lib/types/health';

const annexClinics = [
    'davila-vespucio', 'davila', 'hospital-universidad-chile', 'cordillera',
    'hospital-parroquial-san-bernardo', 'hospital-profesor',
] as const;

// Publish only the currently downloadable original; other documented rows await source recovery.
const plans = [
    { code: "13-SF267-26", name: "SELECT FULL 260 07 26", hospital: 100, outpatient: 80, hospitalUc: 100,
      sha256: "5c50f5f4cce74412f9adb4e16eb4eaf223b5a7a186a8e06f62403916ebfc2b1a" },
] as const;

const general = [
    'Cobertura en la red indicada, con bono y equipo médico de convenio. Confirma que la prestación esté cubierta y que el prestador pueda realizarla.',
    'La ficha indica habitación individual para la cobertura hospitalaria.',
];

export const consaludAnnexEvidence: readonly HealthClinicCoverageEvidence[] = plans.flatMap(plan => {
    const file = `https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/${plan.code}-FULL.pdf`;
    const shared = {
        isapreCode: 107, planCode: plan.code, planName: plan.name, catalogPeriod: '202609',
        careMode: 'preferente' as const, reviewedOn: '2026-12-04', sourceSha256: plan.sha256,
        conditionsUrl: `${file}#page=6`,
    };
    const fromAnnex = annexClinics.map(clinicId => ({
        ...shared, clinicId, hospitalAndMajorOutpatientPct: plan.hospital, outpatientPct: plan.outpatient,
        sourceUrl: `${file}#page=4`, sourcePage: 4,
        conditions: [...general,
            ...(clinicId === 'davila' ? ['La nota A.3 especifica centros adicionales para atención ambulatoria. No se extiende a hospitalización.'] : []),
            ...(clinicId === 'hospital-universidad-chile' ? ['La nota A.2 incluye Clínica Universidad de Chile Quilín en la oferta hospitalaria. No indica allí un porcentaje ambulatorio separado para Quilín.'] : []),
        ],
    }));
    // The page names this hospital on the inpatient side; do not apply the generic
    // ambulatory rate of the network to the individual hospital.
    const uc: HealthClinicCoverageEvidence = {
        ...shared, clinicId: 'hospital-clinico-uc', hospitalAndMajorOutpatientPct: plan.hospitalUc,
        hospitalOnly: true, outpatientPct: null, sourceUrl: `${file}#page=2`, sourcePage: 2,
        conditions: [...general, 'El porcentaje ambulatorio de la red no verifica el de este hospital.'],
    };
    return [...fromAnnex, uc];
});
