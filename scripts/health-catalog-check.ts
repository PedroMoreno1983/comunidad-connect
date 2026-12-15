// Valida el corte descargado sin claves, red ni escrituras.
import { readFileSync } from 'node:fs';
import { zipLines } from '../src/lib/health/importer';
import { parsePlanLine, addCoverageLine } from '../src/lib/health/superintendencia';
import { HEALTH_CLINIC_EVIDENCE, healthClinicPlanKey } from '../src/lib/health/clinicCoverage';
import { ISAPRES } from '../src/lib/health/rules';
import type { HealthCoverageSummary } from '../src/lib/types/health';

async function check() {
    const [month, plans, coverage] = process.argv.slice(2);
    if (!/^\d{4}(0[1-9]|1[0-2])$/.test(month) || !coverage) throw Error('Uso: jiti scripts/health-catalog-check.ts AAAAMM planes.zip coberturas.zip');
    const insurers = ISAPRES.filter(i => i.open);
    const keys = new Set<string>();
    const network = new Set<string>();
    for await (const line of zipLines(readFileSync(plans))) {
        const row = parsePlanLine(line);
        if (!row?.selling || !insurers.some(i => i.code === row.isapre_code)) continue;
        if (row.period !== month) throw Error('Período de planes incorrecto');
        const key = row.isapre_code + '|' + row.plan_code;
        if (keys.has(key)) throw Error('Plan duplicado ' + key);
        keys.add(key);
        network.add(healthClinicPlanKey(row.isapre_code,row.plan_code,month,row.care_mode));
    }
    const summaries = new Map<string, Record<keyof HealthCoverageSummary, number[]>>();
    for await (const line of zipLines(readFileSync(coverage))) {
        if (line.split('|',2)[1] !== month) throw Error('Período de cobertura incorrecto');
        addCoverageLine(summaries,line,keys);
    }
    const verified = new Set(HEALTH_CLINIC_EVIDENCE.map(e => healthClinicPlanKey(e.isapreCode,e.planCode,e.catalogPeriod,e.careMode)).filter(k => network.has(k)));
    const counts = insurers.map(i => [i.name, [...keys].filter(k => k.startsWith(i.code + '|')).length] as const);
    console.log({month, selling:keys.size, coverage:summaries.size, verifiedClinicPlans:verified.size, counts});
    if (!verified.size || !summaries.size || counts.some(([,n]) => !n)) throw Error('Revisión pendiente. Falta evidencia de clínicas, coberturas o instituciones en este corte.');
}
check().catch(error => {console.error(error.message); process.exitCode = 1;});
