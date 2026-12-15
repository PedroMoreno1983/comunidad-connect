import {parseHealthCurrentPrice, parseHealthReportedPercentage} from './currentPlan';

// Solo líneas completas y rotuladas. No inferir montos de tablas, topes o códigos.
export function readStatement(text: string) {
    const lines = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .split(/\r?\n/).map(line => line.trim());
    const unique = (pattern: RegExp) => {
        const matches = lines.flatMap(line => line.match(pattern)?.slice(1).join('') ?? []);
        return matches.length === 1 ? matches[0] : '';
    };
    const amount = unique(/^(?:precio mensual|valor mensual|precio total mensual|cotizacion pactada)\s*:?\s*((?:uf|\$|clp)\s*[\d.,]+|[\d.,]+\s*(?:uf|clp))$/);
    const unit = amount.includes('uf') ? 'UF' as const : 'CLP' as const;
    const raw = amount.replace(/[^\d.,]/g,'');
    const pct = (pattern: RegExp) => {
        const value = unique(pattern);
        return parseHealthReportedPercentage(value) === null ? '' : value;
    };
    return {
        unit, price: parseHealthCurrentPrice(raw, unit) === null ? '' : raw,
        hospital: pct(/^(?:cobertura )?hospitalaria\s*:?\s*([\d.,]+)\s*%$/),
        ambulatory: pct(/^(?:cobertura )?ambulatoria\s*:?\s*([\d.,]+)\s*%$/),
    };
}
