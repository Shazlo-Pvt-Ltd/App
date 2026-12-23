import {
  buyableSubtotalPaise,
  isSoldOut,
  otherSizesInBag,
  soldOutLines,
  unfixableSoldOutLines,
  type SizeOption,
} from '../domain/bagLines';

function line(
  id: string,
  productId: string,
  variantId: string,
  pricePaise: number,
  quantity = 1,
  inStock: boolean | null = true,
) {
  return { id, quantity, product: { id: productId }, variant: { id: variantId, pricePaise, inStock } };
}

describe("the bag's lines", () => {
  it('adds up only what can be bought, each line at its unit price times its quantity', () => {
    const lines = [
      line('l1', 'p1', 'p1-m', 179_900),
      line('l2', 'p2', 'p2-s', 435_000, 2),
      line('l3', 'p3', 'p3-s', 119_900, 1, false),
    ];
    expect(buyableSubtotalPaise(lines)).toBe(179_900 + 2 * 435_000);
  });

  it('counts a size whose stock Core does not track (null) as one that can be bought', () => {
    expect(buyableSubtotalPaise([line('l1', 'p1', 'p1-m', 179_900, 1, null)])).toBe(179_900);
    expect(isSoldOut(line('l1', 'p1', 'p1-m', 179_900, 1, null))).toBe(false);
  });

  it('is nothing for an empty bag or one where everything sold out', () => {
    expect(buyableSubtotalPaise([])).toBe(0);
    expect(buyableSubtotalPaise([line('l1', 'p1', 'p1-m', 179_900, 1, false)])).toBe(0);
  });

  it('lists the lines whose size sold out, and only those', () => {
    const gone = line('l3', 'p3', 'p3-s', 119_900, 1, false);
    expect(soldOutLines([line('l1', 'p1', 'p1-m', 1), gone, line('l2', 'p2', 'p2-s', 1, 1, null)])).toEqual([gone]);
  });

  it("gives the sizes of a line's piece that other lines hold, never its own or another piece's", () => {
    const medium = line('l1', 'p1', 'p1-m', 1);
    const lines = [medium, line('l2', 'p1', 'p1-l', 1), line('l3', 'p2', 'p2-s', 1), line('l4', 'p1', 'p1-xl', 1)];
    expect([...otherSizesInBag(medium, lines)]).toEqual(['p1-l', 'p1-xl']);
    expect(otherSizesInBag(line('l3', 'p2', 'p2-s', 1), lines).size).toBe(0);
  });
});

describe('the sold-out lines no size can fix', () => {
  /** A line of piece `product` in `size`, sold out unless said otherwise. */
  function sized(id: string, product: string, size: string | null, inStock: boolean | null = false) {
    const variantId = `${product}-${(size ?? 'one').toLowerCase()}`;
    return { id, quantity: 1, product: { id: product }, variant: { id: variantId, size, pricePaise: 1, inStock } };
  }
  const option = (product: string, size: string, inStock: boolean | null = true): SizeOption => ({
    id: `${product}-${size.toLowerCase()}`,
    size,
    inStock,
  });
  type Sized = ReturnType<typeof sized>;
  const sizesBy =
    (byProduct: Record<string, SizeOption[] | null>) =>
    (line: Sized): readonly SizeOption[] | null =>
      byProduct[line.product.id] ?? null;

  it('leaves out a sold-out line with another size in stock to pick', () => {
    const lines = [sized('l1', 'p1', 'S')];
    expect(unfixableSoldOutLines(lines, sizesBy({ p1: [option('p1', 'S', false), option('p1', 'M')] }))).toEqual([]);
  });

  it('counts a size whose stock Core does not track as one to pick', () => {
    const lines = [sized('l1', 'p1', 'S')];
    expect(unfixableSoldOutLines(lines, sizesBy({ p1: [option('p1', 'S', false), option('p1', 'M', null)] }))).toEqual(
      [],
    );
  });

  it('gives a sold-out line whose piece has no size left in stock', () => {
    const gone = sized('l1', 'p1', 'S');
    const lines = [gone, sized('l2', 'p2', 'M', true)];
    const sizes = sizesBy({ p1: [option('p1', 'S', false), option('p1', 'M', false)], p2: [option('p2', 'M')] });
    expect(unfixableSoldOutLines(lines, sizes)).toEqual([gone]);
  });

  it('gives a sold-out line whose sizes in stock other lines already hold', () => {
    const gone = sized('l1', 'p1', 'S');
    const lines = [gone, sized('l2', 'p1', 'M', true), sized('l3', 'p1', 'L', true)];
    const sizes = sizesBy({ p1: [option('p1', 'S', false), option('p1', 'M'), option('p1', 'L')] });
    expect(unfixableSoldOutLines(lines, sizes)).toEqual([gone]);
  });

  it('gives a sold-out piece without sizes, whatever Core says of its sizes', () => {
    const oneSize = sized('l1', 'p1', null);
    expect(unfixableSoldOutLines([oneSize], sizesBy({}))).toEqual([oneSize]);
    expect(unfixableSoldOutLines([oneSize], sizesBy({ p1: [option('p1', 'M')] }))).toEqual([oneSize]);
  });

  it("does not count the line's own size, even when Core's sizes still list it in stock", () => {
    const gone = sized('l1', 'p1', 'S');
    expect(unfixableSoldOutLines([gone], sizesBy({ p1: [option('p1', 'S')] }))).toEqual([gone]);
  });

  it('leaves out a line whose sizes Core has not given yet, and every line that can be bought', () => {
    const lines = [sized('l1', 'p1', 'S'), sized('l2', 'p2', null, true), sized('l3', 'p3', 'M', null)];
    expect(unfixableSoldOutLines(lines, sizesBy({ p2: [], p3: [] }))).toEqual([]);
  });
});
