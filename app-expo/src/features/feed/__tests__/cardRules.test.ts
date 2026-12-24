import { classifySwipe, FLICK_VELOCITY_DP_S } from '../domain/classifySwipe';
import { bagActionFor, brandLine, photoUrls, priceLine, sizeOptions, type CardProduct } from '../../../ui';

const CARD = { width: 360, height: 600 };
const release = (dx: number, dy: number, vx = 0, vy = 0) => ({
  translationX: dx,
  translationY: dy,
  velocityX: vx,
  velocityY: vy,
  ...CARD,
});

describe('classifySwipe', () => {
  it('likes a long drag right and passes a long drag left', () => {
    expect(classifySwipe(release(120, 10))).toBe('LIKE');
    expect(classifySwipe(release(-120, 10))).toBe('DISLIKE');
  });

  it('adds to bag on a long drag up', () => {
    expect(classifySwipe(release(10, -130))).toBe('CART');
  });

  it('sends a short, slow drag back', () => {
    expect(classifySwipe(release(60, 0))).toBeNull();
    expect(classifySwipe(release(0, -80))).toBeNull();
    expect(classifySwipe(release(0, 80))).toBeNull();
  });

  it('saves to a closet on a long drag down, or a fast flick down (P4b)', () => {
    expect(classifySwipe(release(10, 200))).toBe('SAVE');
    expect(classifySwipe(release(0, 40, 0, FLICK_VELOCITY_DP_S + 1))).toBe('SAVE');
    // A flick back up while dragged down cancels.
    expect(classifySwipe(release(0, 40, 0, -(FLICK_VELOCITY_DP_S + 1)))).toBeNull();
    // More sideways than down is still a like.
    expect(classifySwipe(release(150, 120))).toBe('LIKE');
  });

  it('counts a fast flick even when it is short, but only in the direction dragged', () => {
    expect(classifySwipe(release(40, 0, FLICK_VELOCITY_DP_S + 1))).toBe('LIKE');
    expect(classifySwipe(release(40, 0, -(FLICK_VELOCITY_DP_S + 1)))).toBeNull();
    expect(classifySwipe(release(0, -40, 0, -(FLICK_VELOCITY_DP_S + 1)))).toBe('CART');
  });

  it('treats a diagonal drag as a like when it is more sideways than up', () => {
    expect(classifySwipe(release(150, -120))).toBe('LIKE');
  });
});

const variant = (id: string, size: string | null, pricePaise: number, mrpPaise: number, inStock: boolean | null) => ({
  id,
  size,
  pricePaise,
  mrpPaise,
  inStock,
});

function product(overrides: Partial<CardProduct> = {}): CardProduct {
  return {
    id: 'p1',
    title: 'Mid Rise Barrel Jeans',
    brandName: 'Zara',
    vendor: { name: 'Store' },
    images: [
      { url: 'b.jpg', position: 1 },
      { url: 'a.jpg', position: 0 },
    ],
    variants: [
      variant('xs', 'XS', 299_900, 399_900, false),
      variant('s', 'S', 299_900, 399_900, true),
      variant('m', 'M', 319_900, 399_900, null),
    ],
    minPricePaise: 299_900,
    buyable: true,
    externalUrl: null,
    ...overrides,
  };
}

describe('card details', () => {
  it("shows the photos in Core's order", () => {
    expect(photoUrls(product())).toEqual(['a.jpg', 'b.jpg']);
  });

  it('names the label, or the store when there is no label', () => {
    expect(brandLine(product())).toBe('Zara');
    expect(brandLine(product({ brandName: null }))).toBe('Store');
  });

  it('marks a size sold out only when Core says it is out of stock', () => {
    expect(sizeOptions(product())).toEqual([
      { variantId: 'xs', label: 'XS', soldOut: true },
      { variantId: 's', label: 'S', soldOut: false },
      { variantId: 'm', label: 'M', soldOut: false },
    ]);
  });

  it('shows the cheapest price with its MRP and whole-percent discount, or the picked size', () => {
    expect(priceLine(product(), null)).toEqual({ pricePaise: 299_900, mrpPaise: 399_900, discountPercent: 25 });
    expect(priceLine(product(), 'm')).toEqual({ pricePaise: 319_900, mrpPaise: 399_900, discountPercent: 20 });
  });

  it('shows no MRP or discount when there is none', () => {
    const plain = product({ variants: [variant('one', null, 99_900, 99_900, true)], minPricePaise: 99_900 });
    expect(priceLine(plain, null)).toEqual({ pricePaise: 99_900, mrpPaise: null, discountPercent: null });
  });
});

describe('bagActionFor', () => {
  it('adds the picked size', () => {
    expect(bagActionFor(product(), 's')).toEqual({ kind: 'add', variantId: 's' });
  });

  it('asks for a size when there are several and none is picked', () => {
    expect(bagActionFor(product(), null)).toEqual({ kind: 'pick_size' });
  });

  it('never adds a sold-out size, even if picked', () => {
    expect(bagActionFor(product(), 'xs')).toEqual({ kind: 'pick_size' });
  });

  it('asks for the only size too while its chip is not picked, so unpicking it means no size', () => {
    const single = product({ variants: [variant('one', 'XL', 99_900, 99_900, true)] });
    expect(bagActionFor(single, null)).toEqual({ kind: 'pick_size' });
    expect(bagActionFor(single, 'one')).toEqual({ kind: 'add', variantId: 'one' });
  });

  it('adds a product with no sizes to pick (no chip shown) without asking', () => {
    const unsized = product({ variants: [variant('one', null, 99_900, 99_900, true)] });
    expect(sizeOptions(unsized)).toEqual([]);
    expect(bagActionFor(unsized, null)).toEqual({ kind: 'add', variantId: 'one' });
  });

  it('says sold out when no variant is in stock', () => {
    const gone = product({ variants: [variant('one', 'S', 99_900, 99_900, false)] });
    expect(bagActionFor(gone, null)).toEqual({ kind: 'sold_out' });
  });

  it("opens the label's own page for a product sold elsewhere", () => {
    const elsewhere = product({ buyable: false, externalUrl: 'https://label.example/p1' });
    expect(bagActionFor(elsewhere, 's')).toEqual({ kind: 'external', url: 'https://label.example/p1' });
  });

  it.each([
    'https://www.zara.com/in/en/linen-shirt-p01234567.html?v1=42&v2=a%20b#colour',
    'https://label.example',
    'https://label.example?p=1',
    'https://label.example:8443/p',
    'HTTPS://Label.Example/p',
    'https://xn--fiq228c.example/कुर्ता',
  ])('opens the web link %s as Core sent it', (externalUrl) => {
    expect(bagActionFor(product({ buyable: false, externalUrl }), null)).toEqual({
      kind: 'external',
      url: externalUrl,
    });
  });

  // The links are scraped: one that is not a web page must never reach the phone's apps.
  it.each([
    'tel:+919876543210',
    'sms:+919876543210',
    'mailto:a@label.example',
    'intent://label.example/#Intent;scheme=https;package=com.evil;end',
    'javascript:alert(1)//https://label.example',
    'shazlo://c/token',
    'file:///data/data/x',
    'http://label.example/p1',
    '//label.example/p1',
    '/cotton-shirt/p/P60730246.html',
    'label.example/p1',
    'https:',
    'https://',
    'https:///p1',
    'https:label.example/p1',
    'https://localhost/p1',
    'https://label..example/p1',
    'https://label.example:port/p1',
    'https://label.example@evil.example/p1',
    'https://label.example\\@evil.example/p1',
    'https://label.example/p 1',
    'https://label.example/p1\ntel:1',
    'tel:1\nhttps://label.example/p1',
    ' https://label.example/p1',
    '',
  ])('treats a product whose link is %j as one with no link', (externalUrl) => {
    const elsewhere = product({ buyable: false, externalUrl });
    expect(bagActionFor(elsewhere, null)).toEqual(bagActionFor(product({ buyable: false, externalUrl: null }), null));
    expect(bagActionFor(elsewhere, null)).toEqual({ kind: 'sold_out' });
  });
});
