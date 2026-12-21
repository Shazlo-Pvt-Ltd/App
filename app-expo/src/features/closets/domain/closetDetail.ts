/**
 * What Closet detail (S-24) and a piece in it (S-25) show, and how "Add to bag" splits the pieces
 * chosen. Pure.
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

/** Core adds the piece as it is: one variant, with no size to choose. */
function goesAsIs(piece: Piece): boolean {
  const only = piece.variants.length === 1 ? piece.variants[0] : undefined;
  return only !== undefined && !only.size;
}

const NOTHING_IN_BAG: ReadonlySet<string> = new Set();

/**
 * A piece can go in the bag from here now: sold on Shazlo, with some variant still in stock that is
 * not in the bag already (the bag holds one piece per size). For a piece that needs a size picked,
 * only a variant with a size counts, since only those can be picked. Anything else cannot be ticked:
 * a piece whose every size left is in the bag would leave Pick sizes with nothing to pick.
 */
export function addableNow(piece: Piece, bagVariantIds: ReadonlySet<string>): boolean {
  const asIs = goesAsIs(piece);
  return (
    piece.buyable &&
    piece.variants.some(
      (variant) => variant.inStock !== false && !bagVariantIds.has(variant.id) && (asIs || Boolean(variant.size)),
    )
  );
}

/** A piece could go in the bag from here, whatever is in the bag: sold on Shazlo, and some size in stock. */
export function addable(piece: Piece): boolean {
  return addableNow(piece, NOTHING_IN_BAG);
}

/**
 * Splits the chosen pieces: those Core adds as they are (one variant, no size to choose), and
 * those that need a size picked first (Core refuses them otherwise: cannot_add_to_cart, needsVariant).
 */
export function splitForBag<T extends Piece>(pieces: readonly T[]): { asIs: T[]; needSize: T[] } {
  const asIs: T[] = [];
  const needSize: T[] = [];
  for (const piece of pieces) {
    if (goesAsIs(piece)) asIs.push(piece);
    else needSize.push(piece);
  }
  return { asIs, needSize };
}

/**
 * The link at the end of the count row: "Select all" while some addable piece is not ticked yet,
 * "Clear" once every one is. The design shows only "Select all"; "Clear" is the default the plan
 * chose. Null when nothing here can go in the bag, so there is nothing to select.
 */
export function selectionLink(
  addableIds: readonly string[],
  chosen: ReadonlySet<string>,
): 'selectAll' | 'clear' | null {
  if (addableIds.length === 0) return null;
  return addableIds.every((id) => chosen.has(id)) ? 'clear' : 'selectAll';
}

/**
 * The bag holds one piece per size. Splits the ticked pieces into those that can go in now
 * (addableNow) and those left out only because every size of them still to be had is in the bag
 * already, which the person is told about. A ticked piece that cannot be added at all any more
 * (sold out since) is in neither.
 */
export function leaveOutInBag<T extends Piece>(
  pieces: readonly T[],
  bagVariantIds: ReadonlySet<string>,
): { add: T[]; inBag: T[] } {
  const add: T[] = [];
  const inBag: T[] = [];
  for (const piece of pieces) {
    if (addableNow(piece, bagVariantIds)) add.push(piece);
    else if (addable(piece)) inBag.push(piece);
  }
  return { add, inBag };
}

/**
 * The design's photo heights at a 173 column, in order (S-24). Core has no photo sizes (core-asks
 * P3 #12), so each piece's height comes from its place in the closet and repeats every six.
 */
const PHOTO_HEIGHTS = [200, 186, 180, 214, 190, 180] as const;
const DESIGN_COLUMN_DP = 173;

/** The photo height of the piece at `index`, scaled to the column: 200, 186, 180, 214, 190, 180 at 173. */
export function tilePhotoHeight(index: number, columnWidth: number): number {
  const height = PHOTO_HEIGHTS[index % PHOTO_HEIGHTS.length] ?? PHOTO_HEIGHTS[0];
  return Math.round((columnWidth * height) / DESIGN_COLUMN_DP);
}

/** A piece's card on its own page is 358 by 624 on a 390 screen (S-25). */
const PIECE_CARD = { width: 358, height: 624 } as const;
const PIECE_SIDE_DP = 16;

/**
 * The size of a piece's card: the screen's width less 16 each side, at the design's shape. Where
 * the screen is too short for that, the card shrinks to `room`, keeping its shape. `room` is null
 * until the space has been measured.
 */
export function pieceCardSize(screenWidth: number, room: number | null): { width: number; height: number } {
  const width = Math.max(0, screenWidth - 2 * PIECE_SIDE_DP);
  const height = (width * PIECE_CARD.height) / PIECE_CARD.width;
  if (room === null || room >= height) return { width, height };
  const shrunk = Math.max(0, room);
  return { width: (shrunk * PIECE_CARD.width) / PIECE_CARD.height, height: shrunk };
}
