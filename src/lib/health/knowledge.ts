/**
 * Lo que el asesor de salud explica, en un lugar: lo muestra la pantalla
 * (preguntas frecuentes) y lo usa CoCo con health_explain.
 *
 * Revisado con Norma el 01-12-2026 contra el texto oficial (BCN). `verified`
 * marca los temas cuya cita se confirmó en el artículo; el resto se apoya en
 * instrucciones de la Superintendencia o en datos oficiales, y lo dice. Para
 * un caso concreto (un fallo, un dictamen, un contrato antiguo), CoCo
 * investiga con research_chilean_law.
 */

export interface HealthTopic {
    id: string;
    title: string;
    body: string;
    norm?: string;
    /** La norma citada se leyó en su texto oficial. */
    verified?: boolean;
}

export const HEALTH_TOPICS: readonly HealthTopic[] = [
    {
        id: 'tipos_de_plan',
        title: 'Libre elección, red preferente o plan cerrado',
        body: 'No son lo mismo y cambian mucho el precio. Libre elección: te atiendes con el prestador que quieras y la isapre bonifica según el arancel del plan. Red preferente: tiene prestadores en convenio con más cobertura; fuera de esa red también te cubre, pero menos. Plan cerrado: solo cubre en los prestadores del plan; fuera de ellos no tienes cobertura, salvo urgencias vitales y GES. Un plan cerrado suele ser el más barato, pero solo conviene si la red te queda cerca y te gusta. La cobertura hospitalaria que informa la Superintendencia para planes preferentes y cerrados es la de su red.',
        norm: 'Modalidades de atención del archivo oficial de planes de la Superintendencia de Salud (Circular IF/N° 207); el contrato fija la forma y condiciones de cada prestación (DFL 1 de 2005, art. 189)',
    },
    {
        id: 'precio_plan',
        title: 'Cómo se calcula lo que pagas en una isapre',
        body: 'La estimación multiplica el precio base por los factores de quienes corresponde cobrar, y suma la prima GES de cada beneficiario. Para las cargas menores de dos años se suspende el cobro del precio base, no el GES. La isapre confirma el precio final y otros cargos. En contratos nuevos no puede ofrecer un precio inferior a la cotización legal calculada sobre el promedio de las rentas de los últimos seis meses, con el tope vigente.',
        norm: 'Circular IF/N° 343 (tabla de factores); Res. Ex. 1.541 de 2025 de la Superintendencia (prima GES 2026)',
    },
    {
        id: 'tabla_factores',
        title: 'Tabla de Factores Única',
        body: 'Desde abril de 2020 los planes usan la misma tabla, sin distinción por sexo. Cotizante: 0,6 (menos de 20), 0,9 (20-24), 1,0 (25-34), 1,3 (35-44), 1,4 (45-54), 2,0 (55-64) y 2,4 (65 o más). Cargas: 0,6; 0,7; 0,7; 0,9; 1,0; 1,4 y 2,2 en los mismos tramos. La Ley 21.674 obligó a ajustar a esta tabla los contratos que usaban tablas propias y a devolver lo cobrado de más, según un plan de pago aprobado por la Superintendencia.',
        norm: 'Circular IF/N° 343 (11-12-2019); Ley 21.674, arts. 2 y 3',
        verified: true,
    },
    {
        id: 'cobertura_minima',
        title: 'La cobertura mínima que la ley exige',
        body: 'Ninguna prestación de un plan puede tener una cobertura menor al 25% de la que el mismo plan da a su prestación genérica, ni menor a lo que Fonasa bonifica en libre elección. Si te bonifican menos, puedes reclamar a la Superintendencia.',
        norm: 'DFL 1 de 2005, art. 190',
        verified: true,
    },
    {
        id: 'ges',
        title: 'GES (Garantías Explícitas en Salud)',
        body: 'Un listado de problemas de salud con garantías de acceso, oportunidad, calidad y protección financiera, igual en Fonasa y en isapres; todo contrato debe incluirlas. En isapre se paga una prima única por beneficiario, sin importar edad ni sexo, que la Superintendencia verifica. Hay que atenderse en la red GES que designa la isapre o Fonasa. Si los copagos de un problema GES superan un deducible, la cobertura adicional cubre el 100% del resto.',
        norm: 'Ley 19.966, art. 6; DFL 1 de 2005, arts. 189 y 205-206 bis',
        verified: true,
    },
    {
        id: 'caec',
        title: 'CAEC (Cobertura Adicional para Enfermedades Catastróficas)',
        body: 'Beneficio de las isapres para enfermedades de alto costo que no son GES: sobre un deducible por evento, cubre casi todo el copago, siempre que te atiendas en la red que designa la isapre. Sus condiciones las fija la Superintendencia, no la ley. Puede venir incluida en el plan o cobrarse aparte: revísalo en tu contrato antes de comparar precios.',
        norm: 'Condiciones de la CAEC de la Superintendencia de Salud (no está en la ley)',
    },
    {
        id: 'preexistencias',
        title: 'Preexistencias y declaración de salud',
        body: 'Al contratar un plan nuevo en una isapre llenas una declaración de salud, y lo declarado puede quedar con cobertura restringida según el contrato. La isapre puede terminar el contrato si la falseas o no la entregas de manera fidedigna, pero la simple omisión de una enfermedad preexistente no le da derecho a terminarlo, salvo que demuestre que le causa perjuicio y que no habría contratado de haberla conocido. GES y urgencias vitales no se pierden. Si tienes una enfermedad crónica, cambiarte de isapre puede costarte cobertura.',
        norm: 'DFL 1 de 2005, art. 201',
        verified: true,
    },
    {
        id: 'cambio_isapre',
        title: 'Cambiarte de plan, de isapre o a Fonasa',
        body: 'El contrato es indefinido: la isapre no puede terminarlo salvo incumplimiento o mutuo acuerdo, y debe ofrecerte un plan nuevo si lo pides por cesantía, por un cambio permanente de tu cotización o de tu grupo familiar. Tú puedes terminarlo y cambiarte de isapre o volver a Fonasa; la Superintendencia exige en general un año de vigencia para hacerlo (confírmalo en tu caso). Para cambiarte de isapre necesitas un agente de ventas de la isapre nueva: Convive compara, pero no contrata.',
        norm: 'DFL 1 de 2005, art. 197 (ex Ley 18.933, art. 38); Ley 18.933, art. 24 ter (agentes de ventas)',
        verified: true,
    },
    {
        id: 'termino_isapre',
        title: 'Cuándo puede la isapre terminar tu contrato',
        body: 'Solo por los incumplimientos del cotizante que enumera la ley, por ejemplo falsear la declaración de salud (con el límite de la simple omisión), o por mutuo acuerdo. Como el contrato es indefinido, no puede terminarlo porque envejezcas o te enfermes.',
        norm: 'DFL 1 de 2005, arts. 197 y 201',
        verified: true,
    },
    {
        id: 'fallecimiento',
        title: 'Si fallece quien cotiza',
        body: 'Si el contrato llevaba al menos un año de vigencia, la isapre debe mantener todos sus beneficios por un año más a los beneficiarios declarados, incluido el hijo que está por nacer.',
        norm: 'DFL 1 de 2005, art. 203',
        verified: true,
    },
    {
        id: 'adecuacion',
        title: 'Alza anual del precio base',
        body: 'Cada año la isapre puede subir el precio base de sus planes hasta un tope que fija la Superintendencia (en 2026, hasta 3,5%, con un límite propio por isapre). Te avisan por carta: tienes plazo para aceptar, pedir otro plan o desafiliarte. Si no respondes, se entiende aceptada.',
        norm: 'DFL 1 de 2005, arts. 197 y 198 bis; proceso de adecuación 2026 de la Superintendencia',
    },
    {
        id: 'ley_corta',
        title: 'Ley Corta de Isapres (21.674)',
        body: 'Obligó a ajustar a la Tabla de Factores Única los contratos con tablas propias y a devolver lo cobrado de más, en cuotas, según un plan aprobado por la Superintendencia. Creó la verificación de la prima GES y la Modalidad de Cobertura Complementaria de Fonasa.',
        norm: 'Ley 21.674, arts. 1, 2, 3 y 11',
        verified: true,
    },
    {
        id: 'cargas',
        title: 'Quiénes pueden estar en tu plan',
        body: 'El contrato cubre a quien cotiza y a sus familiares beneficiarios, y se extiende por ley a los nuevos que declares. Son las personas por las que podrías recibir asignación familiar: cónyuge o conviviente civil sin renta propia relevante, hijos (hasta los 18 años, o 24 si estudian) y otros familiares a tu cargo. La isapre debe aceptarlos. Otra persona que no cumple esos requisitos solo puede entrar si la isapre la acepta (en la práctica, «carga médica», con su propio factor y declaración de salud): no es un derecho.',
        norm: 'DFL 1 de 2005, arts. 136 y 202; régimen de asignaciones familiares (DFL 150 de 1981)',
        verified: true,
    },
    {
        id: 'grupos_sin_parentesco',
        title: 'Personas sin parentesco que quieren un plan juntas',
        body: 'Dos adultos sin matrimonio ni Acuerdo de Unión Civil (por ejemplo, dos mamás solteras con sus hijos) no son beneficiarios legales una de la otra: el contrato cubre a quien cotiza y a sus familiares beneficiarios. Lo normal es que cada una tenga su contrato con sus hijos como cargas. Una puede pedir incluir a la otra, pero la isapre puede negarse, y no encontramos una norma que permita juntar sus cotizaciones en un solo contrato. Los planes grupales los negocia un empleador o una entidad con la isapre. Compara dos planes individuales, o Fonasa más un seguro, y confírmalo con la isapre.',
        norm: 'DFL 1 de 2005, arts. 136 y 202',
    },
    {
        id: 'fonasa_tramos',
        title: 'Tramos de Fonasa',
        body: 'A: personas sin ingresos o carentes de recursos. B: ingreso mensual hasta el ingreso mínimo. C: hasta 1,46 ingresos mínimos (con tres o más cargas pasa a B). D: sobre 1,46 ingresos mínimos (con tres o más cargas pasa a C). Siempre pagas el 7% de tu renta (con tope), sin importar cuántas cargas tengas.',
        norm: 'Ley 18.469, art. 29; Ley 21.830 (ingreso mínimo de $553.553 desde mayo de 2026)',
        verified: true,
    },
    {
        id: 'fonasa_modalidades',
        title: 'Cómo se atiende uno en Fonasa',
        body: 'Atención institucional (red pública): copago cero. Libre elección (tramos B, C y D): compras un bono y te atiendes en clínicas o médicos en convenio; el copago depende del nivel del prestador. GES se atiende en la red designada.',
        norm: 'Ley 18.469',
    },
    {
        id: 'seguro_complementario',
        title: 'Fonasa o isapre más un seguro complementario',
        body: 'El seguro complementario reembolsa parte de lo que pagas después de Fonasa o de la isapre, según el porcentaje, la red, el deducible y los topes de la póliza. No reemplaza a Fonasa ni a la isapre. Se contrata directo con la compañía, con su agente de ventas o con un corredor inscrito en la CMF. Pide la póliza y verifica su código POL. Pide declaración de salud, así que las preexistencias también pueden quedar fuera. El catastrófico solo cubre eventos grandes, sobre un deducible alto, y es más barato.',
        norm: 'DFL 251 de 1931, art. 57 (agentes y corredores de seguros)',
        verified: true,
    },
    {
        id: 'mcc',
        title: 'Cobertura complementaria de Fonasa (MCC)',
        body: 'La Ley 21.674 creó una modalidad para que afiliados de Fonasa se atiendan en una red de prestadores privados pagando una prima extra, licitada a una aseguradora; su seguro catastrófico rige recién desde el tercer año de la ley. La segunda licitación fue declarada desierta según la Cuenta Pública 2026 del Minsal. Confirma la disponibilidad actual con Fonasa antes de considerarla.',
        norm: 'Ley 21.674, art. 1 (arts. 144 bis y siguientes del DFL 1) y art. cuarto transitorio',
        verified: true,
    },
    {
        id: 'excedentes',
        title: 'Excedentes y cotización adicional',
        body: 'En un contrato vigente se pueden generar excedentes por diferencias entre la cotización legal y el precio pactado, con reglas de adecuación y límites. Un precio de catálogo por debajo del 7% referencial no implica excedente en un contrato nuevo; confirma el cálculo con tu isapre.',
        norm: 'DFL 1 de 2005, art. 188',
        verified: true,
    },
];

export function findHealthTopics(query: string): HealthTopic[] {
    const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    const words = fold(query).split(/[^a-z0-9]+/).filter(word => word.length >= 3);
    if (!words.length) return [...HEALTH_TOPICS];
    return HEALTH_TOPICS
        .map(topic => ({ topic, score: words.filter(word => fold(`${topic.id} ${topic.title} ${topic.body}`).includes(word)).length }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map(item => item.topic);
}
