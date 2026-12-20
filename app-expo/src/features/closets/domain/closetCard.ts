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

/** A closet name as Core takes it: trimmed, 1 to 80 characters. Null when it is fine. */
export function nameProblem(name: string, max: number): 'empty' | 'tooLong' | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length > max) return 'tooLong';
  return null;
}
