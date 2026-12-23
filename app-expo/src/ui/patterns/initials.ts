/**
 * The letters on a person's avatar. Pure.
 *
 * The design draws two letters ("RS", "PM"), but Core gives first names only, so this is one letter
 * until Core has last names too (core-asks P2 #7).
 */
export function initials(firstName: string): string {
  return firstName.trim().charAt(0).toUpperCase() || '?';
}
