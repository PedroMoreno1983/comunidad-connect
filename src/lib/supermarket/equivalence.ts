import { compatibleAttributes } from './attributes';
import { foldAccents, matchesMilkVariant, matchAnchor, matchesRequestedGrade, significantWords } from '@/lib/supermarket/text';
import { parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import { presentationGroup, productMeasurementInBaseUnits } from './basket';
import { paperFormat } from './paper';
import type { SupermarketCatalogProduct, SupermarketSearchCandidate } from '@/lib/types';

const OWN_BRANDS = new Set(['lider', 'jumbo', 'santa isabel', 'unimarc', 'acuenta']);
const FORMAT_WORDS = new Set(['caja', 'botella', 'bolsa', 'paquete', 'pack', 'unidad', 'unidades', 'natural']);
const IMPORTANT_GROUPS = [
  ['entera', 'entero', 'semidescremada', 'semidescremado', 'descremada', 'descremado'],
  ['sin lactosa', 'deslactosada', 'deslactosado'],
  ['sin azucar', 'light', 'diet', 'zero'],
  ['chocolate', 'frutilla', 'vainilla', 'platano'],
  ['integral', 'blanco'],
  ['con sal', 'sin sal'],
];

function normalized(value: string) {
  return foldAccents(value).replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function measurement(name: string): string | null {
  const size = productMeasurementInBaseUnits(name);
  const count = normalized(name).match(/\b(\d+)\s*(?:un|unidades?|uds?|rollos?)\b/)?.[1]
    ?? name.match(/\b(\d+)\s*[x×]\s*\d/i)?.[1];
  if (size) return [size.dimension, size.amount, count ?? '1'].join(':');
  return count ? 'count:' + count : null;
}

function productName(name: string) {
  return normalized(name.replace(/\b\d+(?:[.,]\d+)?\s*(?:kilogramos?|kilos?|kg|gramos?|gr|g|litros?|lt|l|ml|cc)\b/gi, ' '));
}

function descriptor(product: { name: string; brand?: string }) {
  const name = productName(product.name);
  const brand = normalized(product.brand || '');
  const withoutBrand = brand ? name.replace(new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), ' ') : name;
  return significantWords(withoutBrand).filter(word => !FORMAT_WORDS.has(word) && !/^\d+$/.test(word));
}

export function comparisonTerm(product: { name: string; brand?: string }): string {
  const brand = normalized(product.brand || '');
  const name = productName(product.name);
  const unbranded = brand && name.includes(brand) ? name.replace(brand, ' ').replace(/\s+/g, ' ').trim() : name;
  const size = productMeasurementInBaseUnits(product.name);
  const suffix = size ? ' ' + size.amount + (size.dimension === 'mass' ? ' g' : ' ml') : '';
  return parseGroupShoppingList(unbranded + suffix, true)[0]?.term ?? unbranded;
}

/** A cross-store result is a possible substitute only when its declared attributes agree. */
export function comparableProduct(
  source: SupermarketCatalogProduct,
  candidate: SupermarketSearchCandidate,
): 'same_brand' | 'equivalent' | null {
  if (!matchesRequestedGrade(source.name, candidate.name)) return null;
  if (!matchesMilkVariant(source.name, candidate.name)) return null;
  if (!compatibleAttributes(source.name, candidate.name, false, candidate.brand)
    || !compatibleAttributes(candidate.name, source.name, false, source.brand)) return null;
  if (presentationGroup(source.name, source.name) !== presentationGroup(source.name, candidate.name)) return null;
  const paper = paperFormat(source.name);
  const other = paperFormat(candidate.name);
  if (paper || other) {
    if (!paper?.layers || !paper.metres || !paper.rolls || paper.layers !== other?.layers
      || paper.metres !== other.metres || paper.rolls !== other.rolls) return null;
  }
  if (matchAnchor(comparisonTerm(source)) !== matchAnchor(comparisonTerm(candidate))) return null;
  const sourceMeasure = measurement(source.name);
  const candidateMeasure = measurement(candidate.name);
  if (sourceMeasure !== candidateMeasure) return null;
  if (!sourceMeasure && (!source.salesUnit || source.salesUnit !== candidate.salesUnit)) return null;
  const sourceName = normalized(source.name);
  const candidateName = normalized(candidate.name);
  for (const group of IMPORTANT_GROUPS) {
    const sourceValues = group.filter(word => sourceName.includes(word));
    const candidateValues = group.filter(word => candidateName.includes(word));
    if (sourceValues.join('|') !== candidateValues.join('|')) return null;
  }
  const sourceWords = descriptor(source);
  const candidateWords = new Set(descriptor(candidate));
  if (sourceWords.length === 0 || !sourceWords.every(word => candidateWords.has(word))) return null;
  const sourceBrand = normalized(source.brand);
  const candidateBrand = normalized(candidate.brand || '');
  if (sourceBrand && sourceBrand === candidateBrand && !OWN_BRANDS.has(sourceBrand)) return 'same_brand';
  return 'equivalent';
}
