/**
 * What My Bag works out from its lines (S-28, S-29). Pure.
 *
 * Core's `Cart.subtotalPaise` counts sold-out lines too, and Core has no subtotal of what can be
 * bought yet (core-asks P1 #2), so the bag adds up the lines that can be bought itself. `inStock`
 * null means Core does not track stock for that size, which is not sold out: only false is left
 * out.
 */

/** How many of one size a person can ask for in the bag (decided 2026-12-16). Core allows 20 a line. */
export const BAG_QUANTITY_MAX = 5;

export interface LineAmount {
  quantity: number;
  variant: { pricePaise: number; inStock?: boolean | null };
}

export interface LineIdentity {
  id: string;
  variant: { id: string };
  product: { id: string };
}

/** Whether a line's size sold out since it went into the bag. */
export function isSoldOut(line: { variant: { inStock?: boolean | null } }): boolean {
  return line.variant.inStock === false;
}

/** The lines whose size sold out: checkout waits until each has another size or is removed. */
export function soldOutLines<Line extends Pick<LineAmount, 'variant'>>(lines: readonly Line[]): Line[] {
  return lines.filter(isSoldOut);
}

/** Whole paise of every line that can be bought: its unit price times its quantity. */
export function buyableSubtotalPaise(lines: readonly LineAmount[]): number {
  return lines.reduce((sum, line) => (isSoldOut(line) ? sum : sum + line.variant.pricePaise * line.quantity), 0);
}

/**
 * The sizes of this line's piece that other lines of the bag already hold, as variant ids. The bag
 * holds one line per size, so a line is not changed to one of these.
 */
export function otherSizesInBag(line: LineIdentity, lines: readonly LineIdentity[]): ReadonlySet<string> {
  return new Set(
    lines
      .filter((other) => other.id !== line.id && other.product.id === line.product.id)
      .map((other) => other.variant.id),
  );
}

/** A size of a line's piece, as the bag's size chips know it. */
export interface SizeOption {
  id: string;
  size?: string | null;
  inStock?: boolean | null;
}

export interface LineToFix extends LineIdentity {
  variant: { id: string; size?: string | null; inStock?: boolean | null };
}

/**
 * The sold-out lines that no size pick can fix, so only removing them opens checkout: a piece
 * without sizes, or one with no size in stock (stock not tracked counts as in stock) that another
 * line does not already hold. `sizesOf` gives every size of a line's piece, or null while Core has
 * not said; such a line counts as one a size may still fix.
 */
export function unfixableSoldOutLines<Line extends LineToFix>(
  lines: readonly Line[],
  sizesOf: (line: Line) => readonly SizeOption[] | null | undefined,
): Line[] {
  return lines.filter((line) => {
    if (!isSoldOut(line)) return false;
    if (!line.variant.size) return true;
    const options = sizesOf(line);
    if (!options) return false;
    const held = otherSizesInBag(line, lines);
    return !options.some(
      (option) => option.size && option.id !== line.variant.id && option.inStock !== false && !held.has(option.id),
    );
  });
}
