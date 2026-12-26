const VERSION = /^\d{1,9}(\.\d{1,9}){0,3}$/;

function parts(version: string): number[] | null {
  const text = version.trim();
  return VERSION.test(text) ? text.split('.').map(Number) : null;
}

/**
 * Whether `installed` comes before `minimum`, number by number, so 4.9.0 is older than 4.10.0 and 4
 * is the same as 4.0.0. Null when either is not one to four numbers with dots: the caller decides,
 * and nothing is guessed.
 */
export function isOlderVersion(installed: string, minimum: string): boolean | null {
  const [mine, needed] = [parts(installed), parts(minimum)];
  if (!mine || !needed) return null;
  for (let i = 0; i < Math.max(mine.length, needed.length); i += 1) {
    const difference = (mine[i] ?? 0) - (needed[i] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
}
