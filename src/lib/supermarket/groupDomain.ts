import type {
  SupermarketGroupComparisonItem,
  SupermarketMeasurementUnit,
  SupermarketSearchCandidate,
} from '@/lib/types';

export type GroupItemInput = { term: string; quantity: number; unit?: SupermarketMeasurementUnit };
export type GroupSettlementContribution = { userId: string; term: string; quantity: number };
export type GroupSettlementBasketItem = { requestedTerm: string; lineTotal: number };
export const MAX_SHOPPING_LIST_CHARS = 12_000;
export const MAX_SHOPPING_LIST_ITEMS = 200;

/** Parenthetical aliases help a person read a list but can make every word mandatory in catalog matching. */
export function stripOptionalProductClarifications(value: string): string {
  return value.replace(/\s*\(([^)]+)\)/g, (whole, note: string) => (
    /\d|\b(sin|con|descremad[ao]|enter[ao]|light|integral|gluten|az[uú]car|lactosa|sal|bajo|alta?|lata|bolsa|pack|caja)\b/i.test(note)
      ? whole : ''
  ));
}

function collapseDuplicatedList(value: string): string {
  const lines = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length < 8 || lines.length % 2 !== 0) return value;
  const half = lines.length / 2;
  const first = lines.slice(0, half);
  const second = lines.slice(half);
  return first.every((line, index) => line === second[index]) ? first.join('\n') : value;
}

function normalizeTerm(value: string): string {
  return stripOptionalProductClarifications(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 80);
}

function normalizeMeasurementUnit(value: string): SupermarketMeasurementUnit {
  const unit = value.toLowerCase();
  if (/^(?:kg|kgs|kilo|kilos|kilogramo|kilogramos)$/.test(unit)) return 'kg';
  if (/^(?:g|gr|gramo|gramos)$/.test(unit)) return 'g';
  if (/^(?:l|lt|litro|litros)$/.test(unit)) return 'l';
  return 'ml';
}

const MEASURE_UNIT = 'kg|kgs|kilos?|kilogramos?|g|gr|gramos?|l|lt|litros?|ml|cc';
const LEADING_PACKAGE_SIZE = new RegExp(`^(\\d{1,5}(?:[.,]\\d{1,3})?)\\s*(${MEASURE_UNIT})\\s+(?:de\\s+)?(.+)$`, 'i');
const TRAILING_PACKAGE_SIZE = new RegExp(`^(.+?)\\s+(\\d{1,5}(?:[.,]\\d{1,3})?)\\s*(${MEASURE_UNIT})\\s*$`, 'i');

/** Integer sizes stay readable (1 kg, 500 g). Decimals become base units so "1,5 L" survives normalization. */
function canonicalPackageLabel(amountRaw: string, unitRaw: string): string {
  const amount = Number(amountRaw.replace(',', '.'));
  const unit = normalizeMeasurementUnit(unitRaw);
  const short = unit === 'kg' ? 'kg' : unit === 'g' ? 'g' : unit === 'l' ? 'l' : 'ml';
  if (Number.isFinite(amount) && Number.isInteger(amount)) return `${amount} ${short}`;
  const base = Math.round(amount * (unit === 'kg' || unit === 'l' ? 1000 : 1));
  return `${base} ${unit === 'kg' || unit === 'g' ? 'g' : 'ml'}`;
}

// Con un número de envases explícito, el tamaño describe cada envase, no
// cuánto comprar. "3 cajas de leche de 1 litro" y "3 cajas de leche 1 L"
// deben usar la misma clave de catálogo, incluso en el comparador tradicional.
function packageTerm(name: string): string {
  const size = name.match(TRAILING_PACKAGE_SIZE);
  if (!size) return name;
  return `${size[1].replace(/\s+de$/i, '')} ${canonicalPackageLabel(size[2], size[3])}`;
}
export function parseGroupShoppingList(value: string, preservePackageSize = false): GroupItemInput[] {
  const consolidated = new Map<string, GroupItemInput>();
  const source = collapseDuplicatedList(value.slice(0, MAX_SHOPPING_LIST_CHARS))
    .replace(/(\d),(\d)/g, '$1.$2');
  for (const [index, rawEntry] of source.split(/[,;\n]+/).entries()) {
    let entry = rawEntry
      .trim()
      .replace(/^[-*•]\s*/, '')
      .replace(/^[^\p{L}\p{N}]+/gu, '')
      .replace(/^\d+[.)]\s+/, '');
    if (index === 0) {
      entry = entry
        .replace(/^(?:hola[,.!\s]*)/i, '')
        .replace(/^(?:necesito|quiero|deseo)\s+(?:comprar|agregar|añadir)?\s*:*/i, '')
        .replace(/^(?:comprar|agregar|añadir|lista(?:\s+de\s+compras)?)\s*:*/i, '')
        .trim();
    }
    if (/\d{4,}\s*$/.test(entry)) continue;
    if (!entry) continue;

    let quantity = 1;
    let rawTerm = entry;
    let unit: SupermarketMeasurementUnit | undefined;
    const leadingPackage = entry.match(
      /^(\d{1,3})\s*(?:botellas?|latas?|cajas?|packs?|paquetes?|sachets?|bolsas?|mallas?)\s+(?:de\s+)?(.+)$/i,
    );
    const packageOfCount = entry.match(
      /^(?:paquetes?|packs?|cajas?|bolsas?)\s+de\s+(\d{1,3})\s+(.+)$/i,
    );
    const leadingMeasure = entry.match(
      /^(\d{1,5}(?:\.\d{1,3})?)\s*(kg|kgs|kilos?|kilogramos?|g|gr|gramos?|l|lt|litros?|ml|cc)\s+(?:de\s+)?(.+)$/i,
    );
    const trailingMeasure = entry.match(
      /^(.+?)\s+(\d{1,5}(?:\.\d{1,3})?)\s*(kg|kgs|kilos?|kilogramos?|g|gr|gramos?|l|lt|litros?|ml|cc)\s*$/i,
    );
    const leadingPackageSize = preservePackageSize ? entry.match(LEADING_PACKAGE_SIZE) : null;
    const trailingPackageSize = preservePackageSize ? entry.match(TRAILING_PACKAGE_SIZE) : null;
    const leadingQuantity = entry.match(/^(\d{1,3})\s*(?:x|un(?:idad(?:es)?)?|uds?|u)?\s+(.+)$/i)
      || entry.match(/^(\d{1,3})\s*[xX]\s*(.+)$/);
    const trailingQuantity = entry.match(/^(.+?)\s+[xX]\s*(\d{1,3})(?:\s*(?:un(?:idad(?:es)?)?|uds?|u))?\s*$/i)
      || entry.match(/^(.+?)\s*\((\d{1,3})\)\s*$/)
      || entry.match(/^(.+?)\s+(\d{1,3})(?:\s*(?:un(?:idad(?:es)?)?|uds?|u))?\s*$/i);

    if (leadingPackage) {
      quantity = Number(leadingPackage[1]);
      rawTerm = packageTerm(leadingPackage[2]);
    } else if (packageOfCount) {
      quantity = Number(packageOfCount[1]);
      rawTerm = packageTerm(packageOfCount[2]);
    } else if (trailingPackageSize) {
      const leadingCount = trailingPackageSize[1].match(/^(\d{1,3})\s+(?:[x×]\s+)?(.+)$/i);
      quantity = leadingCount ? Number(leadingCount[1]) : 1;
      const name = leadingCount ? leadingCount[2] : trailingPackageSize[1];
      rawTerm = `${name.replace(/\s+de$/i, '')} ${canonicalPackageLabel(trailingPackageSize[2], trailingPackageSize[3])}`;
    } else if (leadingPackageSize) {
      quantity = 1;
      rawTerm = `${leadingPackageSize[3]} ${canonicalPackageLabel(leadingPackageSize[1], leadingPackageSize[2])}`;
    } else if (leadingMeasure) {
      quantity = Number(leadingMeasure[1]);
      unit = normalizeMeasurementUnit(leadingMeasure[2]);
      rawTerm = leadingMeasure[3];
    } else if (trailingMeasure) {
      quantity = Number(trailingMeasure[2]);
      unit = normalizeMeasurementUnit(trailingMeasure[3]);
      rawTerm = trailingMeasure[1];
      const leadingCount = rawTerm.match(/^(\d{1,3})\s+(.+)$/);
      // "2 leche entera 1 L" son dos envases de 1 L: 2 L, no 1 L (comparador, 21-11-2026).
      // Solo llega aquí sin preservePackageSize, donde la cantidad viaja con su unidad.
      if (leadingCount) {
        rawTerm = leadingCount[2];
        quantity *= Number(leadingCount[1]);
      }
    } else if (leadingQuantity) {
      quantity = Number(leadingQuantity[1]);
      rawTerm = leadingQuantity[2];
      // Bare "6 huevos" describes the contents, not six boxes of six eggs.
      // Explicit "6 paquetes de huevos" continues to mean six packages.
      if (preservePackageSize && quantity > 1 && /^huevos?$/i.test(rawTerm.trim())) {
        rawTerm = `${rawTerm} ${quantity} un`;
        quantity = 1;
      }
    } else if (trailingQuantity && !/\bgrado\s+\d+$/i.test(entry)) {
      quantity = Number(trailingQuantity[2]);
      rawTerm = trailingQuantity[1];
      if (preservePackageSize && /\d+\s*(?:unidades?|un|uds?)$/i.test(entry)
        && /^(?:pilas?|pa[nñ]ales|bolsas|pan\b|tortillas|huevos|ajo\b|choclo\b|esponjas|pa[nñ]os|cepillos?|m[aá]quinas|f[oó]sforos|toallas|protectores|cotonitos|pa[nñ]uelos|empanadas|masa\b|barras|caf[eé]\b)/i.test(rawTerm)) {
        rawTerm += ' ' + quantity + ' un';
        quantity = 1;
      }
    }

    if (unit && !Number.isInteger(quantity)) {
      quantity = Math.round(quantity * (unit === 'kg' || unit === 'l' ? 1000 : 1));
      unit = unit === 'kg' ? 'g' : unit === 'l' ? 'ml' : unit;
    }
    // El número de piezas describe el contenido. Una caja o paquete explícito
    // conserva su propio multiplicador, aun si trae varias unidades.
    if (!unit && !leadingPackage && quantity > 1
      && /^(?:servilletas?|toall(?:as|itas)\s+h[uú]medas|vienesas?|salchichas?)$/i.test(rawTerm.trim())) {
      rawTerm = rawTerm.trim() + ' ' + quantity + ' un';
      quantity = 1;
    }
    const term = normalizeTerm(rawTerm);
    const existing = consolidated.get(term);
    const effectiveUnit = existing?.unit ?? unit;
    const maxQuantity = effectiveUnit === 'g' || effectiveUnit === 'ml'
      ? 50_000
      : 500;
    if (term.length < 2 || quantity < 1 || quantity > maxQuantity) continue;
    const nextQuantity = Math.min(maxQuantity, (existing?.quantity || 0) + quantity);
    consolidated.set(term, { term, quantity: nextQuantity, unit: effectiveUnit });
  }
  return [...consolidated.values()].slice(0, MAX_SHOPPING_LIST_ITEMS);
}

/**
 * Ajusta un reparto calculado con precios de catálogo al total que de verdad se
 * pagó en el supermercado. Proporcional a lo que le tocaba a cada uno, sin
 * perder ni inventar pesos: los sobrantes del redondeo van a las fracciones
 * más grandes, como en allocateGroupCosts.
 */
export function scaleAllocationToTotal(
  allocation: Record<string, number>,
  finalTotal: number,
): Record<string, number> {
  const entries = Object.entries(allocation).filter(([, amount]) => amount > 0);
  const estimated = entries.reduce((sum, [, amount]) => sum + amount, 0);
  const target = Math.max(0, Math.round(finalTotal));
  if (estimated === 0 || entries.length === 0) return { ...allocation };
  const shares = entries.map(([userId, amount]) => {
    const exact = target * amount / estimated;
    return { userId, amount: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  let remainder = target - shares.reduce((sum, share) => sum + share.amount, 0);
  shares.sort((left, right) => right.fraction - left.fraction || left.userId.localeCompare(right.userId));
  for (let index = 0; remainder > 0; index += 1, remainder -= 1) {
    shares[index % shares.length].amount += 1;
  }
  const scaled: Record<string, number> = { ...allocation };
  for (const share of shares) scaled[share.userId] = share.amount;
  return scaled;
}

export function allocateGroupCosts(
  contributions: GroupSettlementContribution[],
  basketItems: GroupSettlementBasketItem[],
  fallbackUserId: string,
): Record<string, number> {
  const totals: Record<string, number> = {};

  for (const basketItem of basketItems) {
    const lineTotal = Math.max(0, Math.round(basketItem.lineTotal));
    if (lineTotal === 0) continue;
    const relevant = contributions.filter(item => (
      item.term === basketItem.requestedTerm && item.quantity > 0
    ));
    const requestedQuantity = relevant.reduce((sum, item) => sum + item.quantity, 0);
    if (requestedQuantity === 0) {
      totals[fallbackUserId] = (totals[fallbackUserId] || 0) + lineTotal;
      continue;
    }

    const shares = relevant.map(item => {
      const exact = lineTotal * item.quantity / requestedQuantity;
      return {
        userId: item.userId,
        amount: Math.floor(exact),
        fraction: exact - Math.floor(exact),
      };
    });
    let remainder = lineTotal - shares.reduce((sum, share) => sum + share.amount, 0);
    shares.sort((left, right) => right.fraction - left.fraction || left.userId.localeCompare(right.userId));
    for (let index = 0; remainder > 0; index += 1, remainder -= 1) {
      shares[index % shares.length].amount += 1;
    }
    for (const share of shares) {
      totals[share.userId] = (totals[share.userId] || 0) + share.amount;
    }
  }

  return totals;
}

/**
 * La canasta cerrada de una compra comunitaria, en el formato que usa el carro
 * de la compra individual (RemoteCartButton). Así ambas llegan al supermercado
 * por el mismo camino.
 */
export function groupItemsForCart(items: SupermarketGroupComparisonItem[]): SupermarketSearchCandidate[] {
  return items.map((item, index) => ({
    id: item.id || item.sku || `${item.store}:${item.productUrl || item.name}:${index}`,
    name: item.name,
    requestedTerm: item.requestedTerm,
    requestedQuantity: item.requestedQuantity,
    quantity: item.quantity,
    packUnits: item.packUnits,
    suppliedQuantity: item.suppliedQuantity,
    price: item.price,
    lineTotal: item.lineTotal,
    store: item.store,
    productUrl: item.productUrl,
    imageUrl: item.imageUrl,
    sku: item.sku,
    offerId: item.offerId,
    salesUnit: item.salesUnit,
  }));
}

/** Una compra con boleta registrada sigue visible mientras alguien deba su parte. */
export function groupOrderStillActive(order: {
  status: string;
  settlements: Array<{ isOrganizer: boolean; paidAt: string | null; amount: number }>;
}): boolean {
  if (order.status === 'cancelled') return false;
  if (order.status !== 'completed') return true;
  return order.settlements.some(item => !item.isOrganizer && !item.paidAt && item.amount > 0);
}
