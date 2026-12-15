import type { HealthClinicCoverageEvidence, HealthClinicId } from '../../types/health';

// Instantánea independiente. El orden es sede, grupo hospitalario, ambulatorio,
// página y, solo cuando la oferta es parcial, porcentaje del primer grupo.
type Site = readonly [HealthClinicId, number | null, number | null, 2 | 4, number?];

function reviewed(code: string, name: string, hash: string, sites: readonly Site[]): HealthClinicCoverageEvidence[] {
    const url = 'https://publicaproductos.consalud.cl/publicaplanespdf/PDF/Full/' + code + '-FULL.pdf';
    return sites.map(([clinicId, hospital, outpatient, page, partial]) => ({
        clinicId, isapreCode: 107, planCode: code, planName: name, catalogPeriod: '202610',
        careMode: 'preferente', reviewedOn: '2026-12-15', sourceSha256: hash,
        sourceUrl: url + '#page=' + page, sourcePage: page, conditionsUrl: url + '#page=6',
        hospitalAndMajorOutpatientPct: hospital, outpatientPct: outpatient,
        ...(partial ? {hospitalPartialPct: partial} : {}),
        ...(clinicId === 'hospital-clinico-uc' ? {hospitalOnly: true} : {}),
        conditions: [
            'Revisa el convenio del equipo médico, el bono, la disponibilidad y los topes de cada prestación. La habitación de referencia es la individual estándar.',
            'El porcentaje ambulatorio corresponde al grupo de consultas y exámenes indicado en la ficha. No se extiende a urgencias ni a otras sedes.',
            ...(partial ? ['El porcentaje parcial solo cubre el grupo de día cama, pabellón, exámenes, procedimientos, kinesiología, medicamentos y materiales indicado en la primera columna. Las demás filas hospitalarias quedan en libre elección.'] : []),
            ...(clinicId === 'hospital-clinico-uc' ? ['Solo se identifica este hospital en la columna hospitalaria. No se extrapola la tasa ambulatoria de la red.'] : []),
        ],
    }));
}

export const octoberEvidence = [
    ...reviewed('13-SF127-26', 'SELECT FULL 120 07 26', '8bf5a89cfab5a4574b9f966e66e90264e79b365d999c57a6e72a0e948e0a2c59', [
        ['redsalud-vitacura',100,70,2],
        ['redsalud-providencia',100,70,2],
        ['redsalud-santiago',100,70,2],
        ['indisa-maipu',100,70,2],
        ['indisa-providencia',100,70,2],
        ['bupa-santiago',100,70,2],
        ['hospital-clinico-uc',100,null,2],
        ['san-carlos',100,70,2],
        ['santa-maria',90,70,2],
        ['las-condes',80,70,2],
        ['uandes',80,70,2],
        ['davila-vespucio',100,70,4],
        ['davila',100,70,4],
        ['hospital-universidad-chile',100,70,4],
        ['cordillera',100,70,4],
        ['hospital-parroquial-san-bernardo',100,70,4],
        ['hospital-profesor',100,70,4],
    ]),
    ...reviewed('13-LF187-26', 'LIFE FULL 180 07 26', '8021d3ebf0600be16c998d574a2d0532b24be8ac85a09dabca352d391e6c4820', [
        ['redsalud-vitacura',100,80,2],
        ['redsalud-providencia',100,80,2],
        ['redsalud-santiago',100,80,2],
        ['indisa-maipu',100,80,2],
        ['indisa-providencia',100,80,2],
        ['bupa-santiago',90,80,2],
        ['hospital-clinico-uc',70,null,2],
        ['san-carlos',60,70,2],
        ['santa-maria',60,70,2],
        ['davila-vespucio',100,80,4],
        ['davila',100,80,4],
        ['hospital-universidad-chile',90,80,4],
        ['cordillera',90,80,4],
        ['hospital-parroquial-san-bernardo',90,80,4],
        ['hospital-profesor',90,80,4],
    ]),
    ...reviewed('13-LF147-26', 'LIFE FULL 140 07 26', '0694a3d296b7192c8a13b80b6df4fe87e04e74474c8eee12dc557c500c30b7c7', [
        ['redsalud-vitacura',100,70,2], ['redsalud-providencia',100,70,2], ['redsalud-santiago',100,70,2],
        ['indisa-maipu',100,70,2], ['indisa-providencia',100,70,2], ['bupa-santiago',90,70,2],
        ['hospital-clinico-uc',60,null,2], ['san-carlos',50,50,2], ['santa-maria',50,50,2],
        ['davila-vespucio',100,70,4], ['davila',100,70,4], ['hospital-universidad-chile',90,70,4],
        ['cordillera',90,70,4], ['hospital-parroquial-san-bernardo',90,70,4], ['hospital-profesor',90,70,4],
    ]),
    ...reviewed('13-SF267-26', 'SELECT FULL 260 07 26', '9db3513f73730bc7f4f0a99fef83b266af96932e83e24a09e5a2294dfb9c6d01', [
        ['redsalud-vitacura',100,80,2], ['redsalud-providencia',100,80,2], ['redsalud-santiago',100,80,2],
        ['indisa-maipu',100,80,2], ['indisa-providencia',100,80,2], ['bupa-santiago',100,80,2],
        ['uandes',100,80,2], ['san-carlos',100,80,2], ['alemana-santiago',80,80,2],
        ['santa-maria',100,80,2], ['las-condes',100,80,2], ['hospital-clinico-uc',100,null,2],
        ['davila-vespucio',100,80,4], ['davila',100,80,4], ['hospital-universidad-chile',100,80,4],
        ['cordillera',100,80,4], ['hospital-parroquial-san-bernardo',100,80,4], ['hospital-profesor',100,80,4],
    ]),
    ...reviewed('13-EFN47-26', 'EASY FULL NORTE 40 07 26', 'e9c4aaaba0d26d8a7950eeed84f86b8190f0a9aa6791d813282d30feb04aefb3', [
        ['sede-arica-san-jose',null,50,2,70], ['sede-copiapo-atacama',null,50,2,70],
        ['sede-antofagasta-la-portada',null,50,2,60], ['sede-iquique-redsalud',70,50,2],
        ['sede-iquique-tarapaca',70,50,2], ['redsalud-providencia',70,50,2], ['redsalud-santiago',70,50,2],
        ['davila',70,50,2], ['hospital-universidad-chile',70,50,2], ['sede-calama-andes-salud-el-loa',50,50,2],
        ['sede-la-serena-redsalud-elqui',50,50,2], ['indisa-maipu',50,50,2],
    ]),
];
