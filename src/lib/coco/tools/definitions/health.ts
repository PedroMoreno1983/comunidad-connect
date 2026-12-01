import 'server-only';

/** Definiciones de herramientas de CoCo: asesor de salud (isapres, Fonasa y seguros). Todas de solo lectura. */

export const HEALTH_TOOL_DEFINITIONS = [
    {
        name: 'health_compare_plans',
        description: 'Compara el plan de salud de la persona con todos los planes de isapre en venta (datos abiertos de la Superintendencia), con Fonasa y con Fonasa más un seguro complementario o catastrófico. Calcula el precio real para su familia con la Tabla de Factores Única y la prima GES, y lo compara con su 7% legal. Úsala cuando pregunte si le conviene su isapre, Fonasa, cambiarse de plan o contratar un seguro. Pide edad de quien cotiza, edades de las cargas, renta imponible y región si no las sabes. No pidas diagnósticos. Solo lectura: no contrata nada.',
        input_schema: {
            type: 'object' as const,
            properties: {
                cotizante_age: { type: 'number', description: 'Edad de quien cotiza.' },
                dependents_ages: { type: 'string', description: 'Edades de las cargas separadas por coma, por ejemplo "36, 8, 5". Vacío si no tiene.' },
                taxable_income: { type: 'number', description: 'Renta imponible mensual en pesos.' },
                region: { type: 'number', description: 'Región 1 a 16 (13 = Metropolitana).' },
                current_isapre: { type: 'string', description: 'Isapre actual, si tiene (Banmédica, Colmena, Consalud, Cruz Blanca, Esencial, Nueva Masvida, Vida Tres).' },
                current_plan_code: { type: 'string', description: 'Código del plan actual, como aparece en la cartola o el contrato.' },
                current_monthly_uf: { type: 'number', description: 'Lo que paga hoy en UF, si lo sabe.' },
                usage: { type: 'string', enum: ['bajo', 'medio', 'alto'], description: 'Cuánto usa la familia consultas, exámenes y hospitalización.' },
                preferred_network: { type: 'string', description: 'Clínica o red preferida, si tiene (se busca en el nombre del plan).' },
                needs_birth_coverage: { type: 'boolean', description: 'Si planea un embarazo: descarta planes con cobertura reducida de parto.' },
                supplementary_premium_uf: { type: 'number', description: 'Prima mensual de un seguro complementario que ya cotizó, en UF.' },
            },
            required: ['cotizante_age', 'taxable_income', 'region'],
        },
    },
    {
        name: 'health_find_plan',
        description: 'Busca un plan de isapre por código o nombre para identificar el plan actual de la persona (sale en la cartola o el contrato). Devuelve isapre, código, nombre, si se vende y precio base. Solo lectura.',
        input_schema: {
            type: 'object' as const,
            properties: {
                query: { type: 'string', description: 'Código o parte del nombre del plan.' },
                isapre: { type: 'string', description: 'Nombre de la isapre, opcional.' },
            },
            required: ['query'],
        },
    },
    {
        name: 'health_explain',
        description: 'Explica reglas del sistema de salud chileno con su norma: precio de un plan, Tabla de Factores Única, GES, CAEC, preexistencias, cambiarse de isapre o a Fonasa, alza anual, Ley Corta, quiénes pueden ser cargas (también personas sin parentesco o convivientes), tramos y modalidades de Fonasa, seguros complementarios, MCC y excedentes. Para fallos, dictámenes o un caso concreto, complementa con research_chilean_law.',
        input_schema: {
            type: 'object' as const,
            properties: { topic: { type: 'string', description: 'Tema o pregunta, por ejemplo "puedo agregar a mi amiga a mi plan".' } },
            required: ['topic'],
        },
    },
] as const;
