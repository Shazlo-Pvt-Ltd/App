/**
 * What Closet detail shows and how "Add to bag" splits the pieces chosen (design screen
 * "ClosetDetail"). Pure.
 */

export type ClosetRole = 'OWNER' | 'EDITOR' | 'VIEWER';

export interface Member {
  id: string;
  firstName: string;
  role: ClosetRole;
}

/** The person's own role in the closet; null if they are not in it (Core would not show it). */
export function myRole(members: readonly Member[], meId: string): ClosetRole | null {
  return members.find((member) => member.id === meId)?.role ?? null;
}

/** Owners and editors add and remove pieces and share the closet; viewers only look. */
export function canEdit(role: ClosetRole | null): boolean {
  return role === 'OWNER' || role === 'EDITOR';
}

/**
 * The members row: "Only you", "You and Priya", "You, Priya and Neha", or
 * "You, Priya and 3 others". As a string key under `closetDetail.people` and its values.
 */
export function peopleLine(
  members: readonly Member[],
  meId: string,
): { key: 'onlyYou' | 'two' | 'three' | 'more'; names: string[]; others: number } {
  const others = members.filter((member) => member.id !== meId).map((member) => member.firstName);
  if (others.length === 0) return { key: 'onlyYou', names: [], others: 0 };
  if (others.length === 1) return { key: 'two', names: others, others: 0 };
  if (others.length === 2) return { key: 'three', names: others, others: 0 };
  return { key: 'more', names: others.slice(0, 1), others: others.length - 1 };
}

export interface Piece {
  id: string;
  buyable: boolean;
  variants: readonly { id: string; size?: string | null; inStock?: boolean | null }[];
}

/** A piece can go in the bag from here: sold on Shazlo, and some size still in stock. */
export function addable(piece: Piece): boolean {
  return piece.buyable && piece.variants.some((variant) => variant.inStock !== false);
}

/**
 * Splits the chosen pieces: those Core adds as they are (one variant, no size to choose), and
 * those that need a size picked first (Core refuses them otherwise: cannot_add_to_cart, needsVariant).
 */
export function splitForBag<T extends Piece>(pieces: readonly T[]): { asIs: T[]; needSize: T[] } {
  const asIs: T[] = [];
  const needSize: T[] = [];
  for (const piece of pieces) {
    const only = piece.variants.length === 1 ? piece.variants[0] : undefined;
    if (only && !only.size) asIs.push(piece);
    else needSize.push(piece);
  }
  return { asIs, needSize };
}
