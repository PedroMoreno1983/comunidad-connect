import { HEALTH_CLINIC_BRANCHES, type HealthClinicCoverageEvidence, type HealthClinicId } from '../../types/health';
import { ISAPRES } from '../rules';

type CatalogRow = { isapre_code: number; plan_code: string; name: string; period: string; selling: boolean; care_mode: string };
export type ClinicImportData = { branches: Partial<Record<HealthClinicId, string>>; evidence: HealthClinicCoverageEvidence[] };
type PdfReview = { sha256: string; pages: string[] };

function requireValue(valid: unknown, reason: string): asserts valid {
    if (!valid) throw new Error(reason);
}
function record(value: unknown): Record<string, unknown> {
    requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), 'Se esperaba un objeto');
    return value as Record<string, unknown>;
}
function list(value: unknown, max: number, min = 0): unknown[] {
    requireValue(Array.isArray(value) && value.length <= max && value.length >= min, 'Cantidad de entradas inválida');
    return value;
}
function text(value: unknown, max: number): string {
    requireValue(typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= max &&
        !/[\u0000-\u001f\u007f]/.test(value), 'Texto inválido');
    return value;
}
function optionalNotes(value: unknown): string[] | undefined {
    return value === undefined ? undefined : [...new Set(list(value, 32).map(note => text(note, 600)))];
}
function integer(value: unknown, min: number, max: number): number {
    requireValue(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max, 'Entero fuera de rango');
    return value;
}
function pct(value: unknown): number | null {
    requireValue(value === null || (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100),
        'El porcentaje verificado debe estar entre 0 y 100 (excluye 0); para desconocido usa null');
    return value;
}
const fold = (value: string) => value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const key = (isapre: number, code: string, period: string, mode: string) => JSON.stringify([isapre, code, period, mode]);
const rowKey = (row: HealthClinicCoverageEvidence) => JSON.stringify([row.clinicId, key(row.isapreCode, row.planCode, row.catalogPeriod, row.careMode)]);
function sourceUrl(value: unknown, insurerWebsite: string): string {
    const url = new URL(text(value, 1200));
    const issuer = new URL(insurerWebsite).hostname.replace(/^www\./, '');
    const trusted = [issuer, 'superdesalud.gob.cl'];
    requireValue(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.search && !url.hash &&
        trusted.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`)),
    'La URL sin parámetros debe ser oficial: de la isapre o de la Superintendencia');
    return url.href;
}
const semantic = (row: HealthClinicCoverageEvidence) => JSON.stringify([
    row.hospitalAndMajorOutpatientPct, row.hospitalPartialPct ?? null, row.outpatientPct, Boolean(row.hospitalOnly), row.sourcePage,
    row.sourceUrl, row.conditionsUrl ?? '', row.conditions ?? [], row.limits ?? [], row.sourceSha256 ?? '',
]);

/** This checks identity and provenance, not the medical or contractual interpretation of the PDF. */
export function validateClinicImport(
    input: unknown,
    catalog: readonly CatalogRow[],
    period: string,
    existing: ClinicImportData,
    curated: readonly HealthClinicCoverageEvidence[],
    readPdf: (basename: string) => PdfReview,
) {
    const manifest = record(input);
    requireValue(manifest.version === 1 && manifest.catalogPeriod === period && /^\d{4}(0[1-9]|1[0-2])$/.test(period), 'Corte del índice distinto al catálogo');
    const branches = { ...existing.branches };
    const names: Record<string, string> = { ...branches, ...HEALTH_CLINIC_BRANCHES };
    for (const [id, label] of Object.entries(record(manifest.branches ?? {}))) {
        requireValue(/^sede-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 100, `Identificador de sede inválido: ${id}`);
        const name = text(label, 180);
        requireValue(!names[id] || names[id] === name, `El nombre de la sede ${id} no coincide`);
        requireValue(!Object.entries(names).some(([otherId, otherName]) => otherId !== id && fold(otherName) === fold(name)),
            `La sede ${id} ya existe con otro identificador`);
        names[id] = name;
        branches[id as HealthClinicId] = name;
    }

    const candidates = new Map<string, CatalogRow | null>();
    for (const plan of catalog) {
        if (plan.period !== period || !plan.selling) continue;
        const code = key(plan.isapre_code, plan.plan_code, plan.period, plan.care_mode);
        if (!candidates.has(code)) candidates.set(code, plan);
        else candidates.set(code, null);
    }
    const evidence = [...existing.evidence];
    const byKey = new Map([...curated, ...evidence].map(row => [rowKey(row), row]));
    const batchKeys = new Set<string>();
    const errors: string[] = [];
    let unchanged = 0;
    const documents = list(manifest.documents, 10_000, 1);
    for (const [index, item] of documents.entries()) {
        try {
            const doc = record(item);
            const isapre = ISAPRES.find(insurer => insurer.code === doc.isapreCode && insurer.open);
            requireValue(isapre, 'Isapre no abierta o desconocida');
            const planCode = text(doc.planCode, 100);
            const mode = doc.careMode;
            requireValue(mode === 'preferente' || mode === 'cerrado', 'Modalidad sin red para este importador');
            const plan = candidates.get(key(isapre.code, planCode, period, mode));
            requireValue(plan, 'No hay un plan único en venta con ese código, isapre, corte y modalidad');
            const filename = text(doc.file, 180);
            requireValue(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.pdf$/i.test(filename), 'Usa solo el nombre local del PDF');
            const url = sourceUrl(doc.sourceUrl, isapre.website);
            const sha = text(doc.sha256, 64);
            requireValue(/^[a-f0-9]{64}$/.test(sha), 'Huella SHA-256 inválida');
            const date = text(doc.reviewedOn, 10);
            requireValue(/^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date)) &&
                new Date(date).toISOString().slice(0, 10) === date &&
                date.replace(/-/g, '').slice(0, 6) >= period && date <= new Date().toISOString().slice(0, 10),
            'Fecha de revisión inválida para el corte');
            requireValue(doc.exactSiteReviewed === true, 'Falta confirmación de revisión de sedes y condiciones');
            const pdf = readPdf(filename);
            requireValue(pdf.sha256 === sha, 'El PDF no coincide con la huella revisada');
            const escaped = planCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            requireValue(pdf.pages.some(page => new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`).test(page)),
                'El código exacto no aparece en el PDF; solicita una versión con texto verificable');
            for (const [siteIndex, entry] of list(doc.sites, 1500, 1).entries()) {
                try {
                    const site = record(entry);
                    const id = text(site.clinicId, 100);
                    requireValue(Object.hasOwn(names, id), `Sede desconocida: ${id}`);
                    const page = integer(site.page, 1, pdf.pages.length);
                    const literal = text(site.siteText, 250);
                    requireValue(fold(pdf.pages[page - 1]).includes(fold(literal)), 'El texto literal de la sede no aparece en la página indicada');
                    const conditionsPage = site.conditionsPage === undefined ? undefined : integer(site.conditionsPage, 1, pdf.pages.length);
                    const hospital = pct(site.hospitalPct);
                    const outpatient = pct(site.outpatientPct);
                    const hospitalPartial = site.hospitalPartialPct === undefined ? null : pct(site.hospitalPartialPct);
                    const conditions = optionalNotes(site.conditions);
                    requireValue(hospitalPartial === null || (hospital === null && conditions?.length),
                        'La cobertura hospitalaria parcial requiere una nota de alcance y no puede ser general');
                    requireValue(hospital !== null || outpatient !== null || hospitalPartial !== null, 'Sin porcentajes verificados para la sede');
                    requireValue(typeof site.hospitalOnly === 'boolean' && (hospital !== null || !site.hospitalOnly),
                        'Indica si hospitalización excluye cirugía mayor ambulatoria');
                    const row: HealthClinicCoverageEvidence = {
                        clinicId: id as HealthClinicId, isapreCode: isapre.code, planCode,
                        planName: plan.name || planCode, catalogPeriod: period, careMode: mode,
                        hospitalAndMajorOutpatientPct: hospital, hospitalPartialPct: hospitalPartial ?? undefined, outpatientPct: outpatient,
                        hospitalOnly: site.hospitalOnly || undefined, conditions, limits: optionalNotes(site.limits),
                        sourceUrl: `${url}#page=${page}`, sourcePage: page, reviewedOn: date, sourceSha256: sha,
                        conditionsUrl: conditionsPage ? `${url}#page=${conditionsPage}` : undefined,
                    };
                    const idKey = rowKey(row);
                    requireValue(!batchKeys.has(idKey), 'Cruce duplicado en el lote');
                    batchKeys.add(idKey);
                    const prior = byKey.get(idKey);
                    if (prior) {
                        requireValue(semantic(prior) === semantic(row), 'Cruce ya publicado con datos distintos; requiere revisión manual');
                        unchanged++;
                    } else {
                        byKey.set(idKey, row);
                        evidence.push(row);
                    }
                } catch (error) {
                    errors.push(`Ficha ${index + 1}, sede ${siteIndex + 1}: ${(error as Error).message}`);
                }
            }
        } catch (error) {
            errors.push(`Ficha ${index + 1}: ${(error as Error).message}`);
        }
    }
    requireValue(errors.length === 0, `${errors.length} error(es); no se emitió el lote:\n${errors.slice(0, 30).join('\n')}`);
    const used = new Set(evidence.map(row => row.clinicId));
    for (const id of Object.keys(branches) as HealthClinicId[]) {
        if (!used.has(id)) delete branches[id];
    }
    return { data: { branches, evidence }, added: evidence.length - existing.evidence.length, unchanged };
}
