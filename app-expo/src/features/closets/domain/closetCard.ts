/**
 * How a closet reads on its card in My Closets (design screen "Closets"). Pure.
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

/** Shared once anyone else is in it. */
export function isShared(members: readonly unknown[]): boolean {
  return members.length > 1;
}

/** The avatar's letter: Core gives first names only. */
export function initial(firstName: string): string {
  return firstName.trim().charAt(0).toUpperCase() || '?';
}

/**
 * A closet name as Core takes it: trimmed, 1 to 80 characters. Null when it is fine.
 *
 * 'taken' when one of the person's closets already has it, capitals and spaces aside. Core does
 * not refuse a second closet of one name; this keeps My Closets free of two that look the same.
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

/** The person's closet name that `name` repeats, capitals and spaces aside; null when none. */
export function sameNameAs(name: string, taken: readonly string[]): string | null {
  const key = nameKey(name);
  return taken.find((other) => nameKey(other) === key) ?? null;
}

function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}
