/**
 * How a closet reads on its card in My Closets (S-22) and in Save to closet (S-17). Pure.
 */

export interface Photo {
  url: string;
  position: number;
}

/** The cover's four tiles: the first photo of each of the newest pieces; fewer leave blanks. */
export function coverPhotos(items: readonly { images: readonly Photo[] }[], tiles = 4): (string | null)[] {
  const photos = items
    .map((item) => [...item.images].sort((a, b) => a.position - b.position)[0]?.url ?? null)
    .filter((url): url is string => url !== null)
    .slice(0, tiles);
  return Array.from({ length: tiles }, (_, index) => photos[index] ?? null);
}

/** The gap between a cover's tiles, both ways. */
export const COVER_TILE_GAP = 3;

/**
 * Change 10's staggered covers (S-22). The design draws four, so repeating them down the list is a
 * build choice. Each is the cover's height as a share of its column's width, and the top row's
 * share of the height left once the gap is taken out.
 */
const COVERS = [
  { height: 1.364, topRow: 0.565 },
  { height: 1.0, topRow: 0.5 },
  { height: 1.133, topRow: 0.5 },
  { height: 1.387, topRow: 0.435 },
] as const;

export interface CoverLayout {
  /** The whole cover, in whole dp: 236, 173, 196 and 240 at a 173 column. */
  height: number;
  /** The two rows of two tiles, 3 apart: 131.6 over 101.4 for the first cover at a 173 column. */
  topRow: number;
  bottomRow: number;
}

/**
 * How tall the cover of the closet at `index` in My Closets is, and how it splits into two rows of
 * tiles. It comes from the position alone, since Core has no photo sizes (core-asks P3 #12).
 */
export function coverLayout(index: number, columnWidth: number): CoverLayout {
  const cover = COVERS[index % COVERS.length] ?? COVERS[0];
  const height = Math.round(columnWidth * cover.height);
  const rows = height - COVER_TILE_GAP;
  const topRow = rows * cover.topRow;
  return { height, topRow, bottomRow: rows - topRow };
}

/** Shared once anyone else is in it. */
export function isShared(members: readonly unknown[]): boolean {
  return members.length > 1;
}

/**
 * A closet name as Core takes it: trimmed, 1 to 80 characters. Null when it is fine.
 *
 * 'taken' when one of the person's closets already has it, capitals and spaces aside. Core does
 * not refuse a second closet of one name (core-asks P3 #13); this keeps My Closets free of two that
 * look the same.
 */
export function nameProblem(
  name: string,
  max: number,
  taken: readonly string[] = [],
): 'empty' | 'tooLong' | 'taken' | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length > max) return 'tooLong';
  if (sameNameAs(trimmed, taken) !== null) return 'taken';
  return null;
}

/**
 * A new name for a closet (Rename closet, under More options). 'unchanged' when, trimmed as Core
 * trims it, it is the name the closet has, so there is nothing to send. New capitals, or spaces
 * inside it added or taken out, make a new name: Core keeps the name as sent. Otherwise as
 * nameProblem, against the names of the person's other closets, where capitals and spaces do not
 * count.
 */
export function renameProblem(
  name: string,
  current: string,
  otherNames: readonly string[],
  max: number,
): 'empty' | 'tooLong' | 'taken' | 'unchanged' | null {
  const trimmed = name.trim();
  if (trimmed && trimmed === current.trim()) return 'unchanged';
  return nameProblem(name, max, otherNames);
}

/** The person's closet name that `name` repeats, capitals and spaces aside; null when none. */
export function sameNameAs(name: string, taken: readonly string[]): string | null {
  const key = nameKey(name);
  return taken.find((other) => nameKey(other) === key) ?? null;
}

function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}
