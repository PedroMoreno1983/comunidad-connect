import { MAX_SHOPPING_LIST_CHARS, parseGroupShoppingList } from '@/lib/supermarket/groupDomain';
import { foldAccents } from '@/lib/supermarket/text';

/** Misma lista aunque cambien mayusculas, acentos o espacios de mas. */
export function savedListKey(body: string): string {
  return foldAccents(body).replace(/\s+/g, ' ').trim().slice(0, MAX_SHOPPING_LIST_CHARS);
}

/** Titulo corto a partir de lo que la lista pide, no de un nombre inventado. */
export function savedListTitle(body: string): string {
  const items = parseGroupShoppingList(body, true);
  if (items.length === 0) return 'Lista de compras';
  const names = items.slice(0, 3).map(item => item.term);
  const extra = items.length > 3 ? ` y ${items.length - 3} más` : '';
  return `${names.join(', ')}${extra}`.slice(0, 80);
}

/**
 * Compra repartida entre tiendas: el enlace de CoCo trae `only` con los
 * productos de esa tienda, separados por este carácter (el parser de listas
 * corta en comas, punto y coma y saltos de línea, nunca en "|").
 */
export const LIST_LINK_ONLY_SEPARATOR = '|';

export function onlyTermsFromLink(value: string | null): string[] {
  if (!value) return [];
  return [...new Set(value.split(LIST_LINK_ONLY_SEPARATOR).map(term => term.trim()).filter(Boolean))].slice(0, 200);
}

/** La parte de la lista que va a una tienda; vacía `only` deja la lista entera. */
export function listItemsForStore<T extends { term: string }>(items: T[], onlyTerms: string[]): T[] {
  if (onlyTerms.length === 0) return items;
  const wanted = new Set(onlyTerms.map(term => foldAccents(term)));
  return items.filter(item => wanted.has(foldAccents(item.term)));
}
