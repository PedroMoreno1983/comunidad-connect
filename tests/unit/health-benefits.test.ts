import { describe, expect, it } from 'vitest';
import { isZip } from '@/lib/health/importer';
import { healthBenefitRows } from '@/lib/health/benefits';
import {
    addArancelLine, addBenefitLine, addCoverageLine, planArancel, resolveArancelId, resolveBenefits, summarizeCoverage,
    type ArancelValues, type BenefitLine,
} from '@/lib/health/superintendencia';
import type { HealthBenefitKey } from '@/lib/types/health';

// Líneas reales de los archivos de la Superintendencia (cortes 202609 y aranceles 2026).
const PLAN = '202609|107|13-EF1001-26|EASY FULL 1 01 26|Z|202601|Sin grupo objetivo específico|Sin grupo|Si Comer.|NNNNSNNNNNNNSNNN|Individual|Prestador Preferente|Cobertura general para parto u honorarios médicos|345|UF|1.50|T|0|Sin adecuación|0.00|No se aplica|0.00|0|1.50|394|Pesos|70|50|Si tiene copago fijo|UF|5900.00|107|42| | | | | |';
const ARANCEL_UF = '76|202604|202603|ISAPRE|UF|0301045|0|HEMOGRAMA|Prestación Incluida en el Arancel Fonasa| | | |0.10|0.00|0|0|2026|';
const ARANCEL_CLP = '107|202606|202604|110|Pesos|0301045|0|HEMOGRAMA|Prestación Incluida en el Arancel Fonasa| | | |4472.00|0.00|0|0|2026|';

describe('arancel de la isapre', () => {
    it('lee el arancel del plan y solo guarda prestaciones frecuentes', () => {
        expect(planArancel(PLAN)).toEqual({ key: '107|13-EF1001-26', isapreCode: 107, arancelId: '394' });
        const values: ArancelValues = new Map();
        addArancelLine(values, ARANCEL_CLP);
        addArancelLine(values, ARANCEL_UF);
        addArancelLine(values, ARANCEL_CLP.replace('|0301045|', '|0000001|'));
        expect([...values.keys()]).toEqual(['107|110|0301045', '76|ISAPRE|0301045']);
        expect(values.get('76|ISAPRE|0301045')).toMatchObject({ unit: 'UF', value: 0.1 });
    });

    it('se queda con la versión vigente más reciente', () => {
        const values: ArancelValues = new Map();
        addArancelLine(values, ARANCEL_CLP);
        addArancelLine(values, ARANCEL_CLP.replace('|202604|110|', '|202601|110|').replace('4472.00', '4000.00'));
        expect(values.get('107|110|0301045')?.value).toBe(4472);
    });

    it('reconoce un arancel renombrado solo si el nombre antiguo es único', () => {
        const known = new Set(['81|ARANCEL MASVIDA MVPC#3 PESOS', '81|ARANCEL MASVIDA Nº1', '107|394']);
        expect(resolveArancelId(107, '394', known)).toBe('394');
        expect(resolveArancelId(81, 'ARANCEL NUEVA MASVIDA NÂ°2 (EX MVPC#3 PESOS)', known)).toBe('ARANCEL MASVIDA MVPC#3 PESOS');
        expect(resolveArancelId(81, 'ARANCEL NUEVO', known)).toBeNull();
        expect(resolveArancelId(81, 'X (EX PESOS)', new Set([...known, '81|OTRO PESOS']))).toBeNull();
    });
});

describe('bonificación por prestación', () => {
    const keep = new Set(['107|P1', '78|CB1']);

    it('convierte un tope en veces arancel con el arancel del plan', () => {
        const lines = new Map<string, Partial<Record<HealthBenefitKey, BenefitLine>>>();
        addBenefitLine(lines, '107|202609|P1|50|Con Tope|0.00|0.00|0.71|60.00|Con Tope|0.00|0.00|0.85|0301045|0|0|', keep);
        addBenefitLine(lines, '107|202609|P1|60|Con Tope|0.00|0.00|1.25|60.00|Con Tope|0.00|0.00|1.80|2004003|0|0|', keep);
        addBenefitLine(lines, '107|202609|OTRO|60|Con Tope|0.00|0.00|1.25|60.00|Con Tope|0.00|0.00|1.80|2004003|0|0|', keep);
        const values: ArancelValues = new Map();
        addArancelLine(values, ARANCEL_CLP);
        const benefits = resolveBenefits(lines.get('107|P1')!, { isapreCode: 107, arancelId: '110' }, values);
        expect(benefits.hemograma).toEqual({ pct: 50, capped: true, cap: { unit: 'CLP', value: 3175 } });
        // El parto usa el lado hospitalario; sin su valor en el arancel, el tope queda sin calcular.
        expect(benefits.parto).toEqual({ pct: 60, capped: true, cap: null });
        expect(lines.has('107|OTRO')).toBe(false);
    });

    it('usa la línea de cada lado cuando la isapre los informa por separado', () => {
        const lines = new Map<string, Partial<Record<HealthBenefitKey, BenefitLine>>>();
        addBenefitLine(lines, '78|202609|CB1|0|Sin Tope|0.00|0.00|0.00|60.00|Con Tope|0.00|0.50|0.00|0101001|0|0|', keep);
        addBenefitLine(lines, '78|202609|CB1|60|Con Tope|0.00|0.50|0.00|0.00|Sin Tope|0.00|0.00|0.00|0101001|0|0|', keep);
        addBenefitLine(lines, '78|202609|CB1|0|Sin Tope|0.00|0.00|0.00|60.00|Con Tope|0.00|0.00|1.50|2004003|0|0|', keep);
        addBenefitLine(lines, '78|202609|CB1|60|Con Tope|0.00|0.00|1.00|0.00|Sin Tope|0.00|0.00|0.00|2004003|0|0|', keep);
        const benefits = resolveBenefits(lines.get('78|CB1')!, null, new Map());
        expect(benefits.consulta_general).toEqual({ pct: 60, capped: true, cap: { unit: 'UF', value: 0.5 } });
        expect(benefits.parto).toMatchObject({ pct: 60, capped: true });
    });

    it('la mediana de cobertura no cuenta la línea del otro lado como 0 %', () => {
        const acc = new Map();
        addCoverageLine(acc, '78|202609|CB1|0|Sin Tope|0.00|0.00|0.00|60.00|Con Tope|0.00|0.00|1.00|0301045|0|0|', keep);
        addCoverageLine(acc, '78|202609|CB1|60|Con Tope|0.00|0.00|1.00|0.00|Sin Tope|0.00|0.00|0.00|0301045|0|0|', keep);
        expect(summarizeCoverage(acc.get('78|CB1')).laboratorio).toBe(60);
    });

    it('muestra el tope en pesos al valor de la UF', () => {
        const rows = healthBenefitRows({
            benefits: {
                consulta_general: { pct: 60, capped: true, cap: { unit: 'UF', value: 0.5 } },
                hemograma: { pct: 70, capped: false, cap: null },
                parto: { pct: 60, capped: true, cap: null },
            },
        }, 40_000);
        expect(rows).toEqual([
            { key: 'consulta_general', label: 'Consulta de medicina general', pct: 60, capClp: 20_000, cap: 'known' },
            { key: 'hemograma', label: 'Hemograma', pct: 70, capClp: null, cap: 'none' },
            { key: 'parto', label: 'Parto normal (honorarios médicos)', pct: 60, capClp: null, cap: 'unknown' },
        ]);
        expect(healthBenefitRows({ benefits: null }, 40_000)).toEqual([]);
    });
});

describe('descarga de la Superintendencia', () => {
    it('trata como no publicado lo que no es un ZIP', () => {
        expect(isZip(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]))).toBe(true);
        expect(isZip(new TextEncoder().encode('<!DOCTYPE html><html>'))).toBe(false);
        expect(isZip(new Uint8Array([]))).toBe(false);
    });
});
