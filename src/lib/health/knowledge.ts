/**
 * Lo que el asesor de salud explica, en un lugar: lo muestra la pantalla
 * (preguntas frecuentes) y lo usa CoCo con health_explain. Afirmaciones
 * prudentes, con su norma. Para un caso concreto (un fallo, un dictamen, un
 * contrato antiguo), CoCo investiga con research_chilean_law.
 */

export interface HealthTopic {
    id: string;
    title: string;
    body: string;
    norm?: string;
}

export const HEALTH_TOPICS: readonly HealthTopic[] = [
    {
        id: 'precio_plan',
        title: 'Cómo se calcula lo que pagas en una isapre',
        body: 'Precio base del plan × la suma de los factores de cada beneficiario (Tabla de Factores Única) + la prima GES por cada beneficiario. Algunos contratos suman la CAEC u otros beneficios adicionales. Si el total supera tu 7% legal, la diferencia la pagas tú (cotización adicional); si es menor, la diferencia queda como excedente en tu isapre.',
        norm: 'DFL 1 de 2005 (Salud), arts. 198-199; Circular IF/N° 343',
    },
    {
        id: 'tabla_factores',
        title: 'Tabla de Factores Única',
        body: 'Desde abril de 2020 todos los planes nuevos usan la misma tabla, sin distinción por sexo. Cotizante: 0,6 (menos de 20), 0,9 (20-24), 1,0 (25-34), 1,3 (35-44), 1,4 (45-54), 2,0 (55-64) y 2,4 (65 o más). Cargas: 0,6; 0,7; 0,7; 0,9; 1,0; 1,4 y 2,2 en los mismos tramos. Desde la Ley 21.674 se aplica a todos los contratos, sin que eso pueda subir el precio de un contrato vigente.',
        norm: 'Circular IF/N° 343 (2019); Ley 21.674 (2024)',
    },
    {
        id: 'ges',
        title: 'GES (Garantías Explícitas en Salud)',
        body: 'Un listado de problemas de salud con garantías de acceso, oportunidad, calidad y protección financiera, igual en Fonasa y en isapres. En isapre se paga una prima única por beneficiario, sin importar edad ni sexo, que la Superintendencia verifica. Las preexistencias no quitan la cobertura GES. Hay que atenderse en la red GES que designa la isapre o Fonasa.',
        norm: 'Ley 19.966; DFL 1 de 2005, arts. 205-206 bis',
    },
    {
        id: 'caec',
        title: 'CAEC (Cobertura Adicional para Enfermedades Catastróficas)',
        body: 'Beneficio de las isapres para enfermedades de alto costo: sobre un deducible por evento, cubre casi todo el copago, siempre que te atiendas en la red cerrada que designa la isapre. Puede venir incluida en el plan o cobrarse aparte: revísalo en tu contrato antes de comparar precios.',
        norm: 'Condiciones de la CAEC (Circular IF/N° 7 y sus modificaciones)',
    },
    {
        id: 'preexistencias',
        title: 'Preexistencias y declaración de salud',
        body: 'Al contratar un plan nuevo en una isapre llenas una declaración de salud. Lo declarado puede quedar con cobertura restringida según el contrato; no declarar algo que conocías puede llevar a que la isapre niegue la cobertura o termine el contrato. GES y urgencias vitales no se pierden. Si tienes una enfermedad crónica, cambiarte de isapre puede costarte cobertura: compáralo con cuidado.',
        norm: 'DFL 1 de 2005, art. 190',
    },
    {
        id: 'cambio_isapre',
        title: 'Cambiarte de plan, de isapre o a Fonasa',
        body: 'El contrato es indefinido. Después del primer año puedes terminarlo y cambiarte de isapre o volver a Fonasa avisando con anticipación; antes del año solo en casos específicos (por ejemplo, cesantía). Cambiarte de plan dentro de la misma isapre se puede pedir en la adecuación anual o cuando la isapre lo ofrezca. Para el cambio de isapre necesitas un agente de ventas de la isapre nueva: Convive compara, pero no contrata.',
        norm: 'DFL 1 de 2005, arts. 189 y 197',
    },
    {
        id: 'adecuacion',
        title: 'Alza anual del precio base',
        body: 'Cada año la isapre puede subir el precio base de sus planes hasta un tope que fija la Superintendencia (en 2026, hasta 3,5%, con un límite propio por isapre). Te avisan por carta: tienes plazo para aceptar, pedir otro plan o desafiliarte. Si no respondes, se entiende aceptada.',
        norm: 'DFL 1 de 2005, art. 197; Ley 21.350',
    },
    {
        id: 'ley_corta',
        title: 'Ley Corta de Isapres (21.674)',
        body: 'Obligó a aplicar la Tabla de Factores Única a todos los contratos y a devolver lo cobrado de más por las tablas antiguas, en cuotas. Creó la verificación de la prima GES por la Superintendencia y permitió una prima extraordinaria transitoria en algunos planes.',
        norm: 'Ley 21.674 (2024)',
    },
    {
        id: 'cargas',
        title: 'Quiénes pueden estar en tu plan',
        body: 'Cargas legales: cónyuge o conviviente civil (con Acuerdo de Unión Civil) que no tenga renta propia sobre el 50% del ingreso mínimo, hijos hasta los 18 años (24 si estudian) y otros familiares que vivan a tus expensas. La isapre está obligada a aceptarlas. Cualquier otra persona puede entrar como carga médica solo si la isapre acepta, con su propio factor y declaración de salud.',
        norm: 'DFL 150 de 1981 (cargas familiares); Ley 20.830 (Acuerdo de Unión Civil)',
    },
    {
        id: 'grupos_sin_parentesco',
        title: 'Personas sin parentesco que quieren un plan juntas',
        body: 'Dos adultos sin matrimonio ni Acuerdo de Unión Civil (por ejemplo, dos mamás solteras con sus hijos) no pueden juntar sus 7% en un mismo contrato: cada una cotiza en su propio contrato, con sus hijos como cargas legales. Una puede pedir incluir a la otra como carga médica, pero la isapre puede rechazarla y su 7% no se suma. Lo habitual es comparar dos planes individuales, o cada una en Fonasa más un seguro. Los planes grupales los negocia un empleador o una entidad con la isapre, no un grupo de personas por su cuenta. Para un caso concreto, conviene confirmarlo con la isapre o la Superintendencia.',
        norm: 'DFL 1 de 2005; DFL 150 de 1981',
    },
    {
        id: 'fonasa_tramos',
        title: 'Tramos de Fonasa',
        body: 'A: sin ingresos. B: renta imponible hasta el ingreso mínimo. C: hasta 1,46 ingresos mínimos. D: sobre eso. Con 3 o más cargas, C pasa a B y D pasa a C. Siempre pagas el 7% de tu renta (con tope), sin importar cuántas cargas tengas.',
        norm: 'Ley 18.469; Ley 21.830 (ingreso mínimo 2026: $553.553)',
    },
    {
        id: 'fonasa_modalidades',
        title: 'Cómo se atiende uno en Fonasa',
        body: 'Atención institucional (red pública): copago cero para todos los tramos. Libre elección (B, C y D): compras un bono y te atiendes en clínicas o médicos en convenio; el copago depende del nivel del prestador. GES se atiende en la red designada.',
        norm: 'Ley 18.469',
    },
    {
        id: 'seguro_complementario',
        title: 'Fonasa o isapre más un seguro complementario',
        body: 'El seguro complementario reembolsa parte de lo que pagas de tu bolsillo después de Fonasa o de la isapre (en general 60% a 80%), con deducible y topes. No reemplaza a Fonasa ni a la isapre. Lo regula la CMF: pide la póliza y verifica su código POL. Pide declaración de salud, así que las preexistencias también pueden quedar fuera. El catastrófico solo cubre eventos grandes, sobre un deducible alto, y es más barato.',
        norm: 'DFL 251 de 1931 (seguros); Norma de Carácter General de la CMF sobre pólizas',
    },
    {
        id: 'mcc',
        title: 'Cobertura complementaria de Fonasa (MCC)',
        body: 'La ley creó una modalidad para que afiliados de Fonasa B, C y D se atiendan en una red de clínicas pagando una prima extra, pero la licitación de la aseguradora no prosperó y a diciembre de 2026 no está operando. No cuentes con ella al decidir.',
        norm: 'Ley 21.674',
    },
    {
        id: 'excedentes',
        title: 'Excedentes y cotización adicional',
        body: 'Si tu plan cuesta menos que tu 7%, la diferencia queda como excedente en una cuenta a tu nombre en la isapre y la puedes usar en copagos o en cotizaciones futuras. Si cuesta más, pagas la diferencia como cotización adicional voluntaria, descontada por planilla.',
        norm: 'DFL 1 de 2005, art. 188',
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
