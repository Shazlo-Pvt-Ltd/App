/**
 * How a store card reads on Stores (S-38), and which deck it opens (S-39). Pure.
 */

/** A collection word on a store card, in the order the card lists them. */
export type StoreGenderWord = 'women' | 'men';

/** The store a card opens: a local store by its vendor id, a big label by its brand. */
export interface StoreTarget {
  kind: 'LOCAL' | 'LABEL';
  /** The vendor id of a LOCAL store, or the brand of a LABEL store. */
  id: string;
  name: string;
}

/** The fields of Core's StoreCard that say which store it is. */
export interface StoreIdentity {
  kind: string;
  vendorId?: string | null;
  brand?: string | null;
  name: string;
}

/**
 * The collections a store has, as its card lists them: Women before Men, each once. Core counts a
 * unisex piece for both collections, so UNISEX reads as both. Anything else is left out.
 */
export function gendersLine(genders: readonly string[]): StoreGenderWord[] {
  const women = genders.some((gender) => gender === 'WOMEN' || gender === 'UNISEX');
  const men = genders.some((gender) => gender === 'MEN' || gender === 'UNISEX');
  const words: StoreGenderWord[] = [];
  if (women) words.push('women');
  if (men) words.push('men');
  return words;
}

/**
 * The deck a card opens: a LOCAL card by its vendorId, a LABEL card by its brand, each as Core gave
 * it. A card without the id its kind needs (missing or blank), or of a kind the app does not know,
 * opens nothing, so the list leaves it out.
 */
export function storeTarget(card: StoreIdentity): StoreTarget | null {
  if (card.kind === 'LOCAL' && card.vendorId?.trim()) return { kind: 'LOCAL', id: card.vendorId, name: card.name };
  if (card.kind === 'LABEL' && card.brand?.trim()) return { kind: 'LABEL', id: card.brand, name: card.name };
  return null;
}
