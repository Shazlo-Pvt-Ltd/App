import Ionicons from '@expo/vector-icons/Ionicons';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { processColor } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  lightColors,
  lightWashes,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { ProductCardFront, type ProductCardFrontProps } from '../ProductCardFront';
import type { CardProduct } from '../productDisplay';

beforeAll(() => {
  initI18n();
});

const jeans: CardProduct = {
  id: 'p1',
  title: 'Mid Rise Barrel Jeans',
  brandName: 'Kalki Studio',
  vendor: { name: 'Studio Store' },
  images: [{ url: 'https://img.example/p1.jpg', position: 0 }],
  variants: [
    { id: 'xs', size: 'XS', pricePaise: 299_900, mrpPaise: 399_900, inStock: false },
    { id: 's', size: 'S', pricePaise: 299_900, mrpPaise: 399_900, inStock: true },
    { id: 'm', size: 'M', pricePaise: 299_900, mrpPaise: 399_900, inStock: true },
  ],
  minPricePaise: 299_900,
  buyable: true,
  externalUrl: null,
  shareUrl: null,
  rating: { average: 4.6, count: 4000 },
  sizeChart: {
    sizeGroup: 'bottoms',
    unit: 'cm',
    columns: ['waist', 'hip', 'inseam', 'length'],
    rows: [
      { size: 'S', values: [68, 92, 77, 101] },
      { size: 'M', values: [72, 96, 78, 102] },
    ],
    photoUrl: null,
  },
};

const onPickSize = jest.fn();
const onDetails = jest.fn();
const onSizeGuide = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
});

const open = (overrides: Partial<CardProduct> = {}, props: Partial<ProductCardFrontProps> = {}) =>
  render(
    <ProductCardFront
      product={{ ...jeans, ...overrides }}
      pickedVariantId={null}
      onPickSize={onPickSize}
      onDetails={onDetails}
      onSizeGuide={onSizeGuide}
      interactive
      {...props}
    />,
  );

/** Vector icons render as a hidden Text holding the glyph. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);
const STAR = glyph(Ionicons.glyphMap.star);

describe('ProductCardFront', () => {
  it('shows the title with no brand line, as the design does', async () => {
    await open();
    expect(screen.getByText('Mid Rise Barrel Jeans')).toBeTruthy();
    expect(screen.queryByText('Kalki Studio')).toBeNull();
    expect(screen.queryByText('Studio Store')).toBeNull();
    expect(screen.queryByText(/kalki/i)).toBeNull();
  });

  it('shows the rating row: the average, a golden star, and the reviews counted compactly', async () => {
    await open();
    const row = screen.getByLabelText('Rated 4.6 from 4000 reviews');
    expect(within(row).getByText('4.6')).toBeTruthy();
    expect(within(row).getByText('|')).toBeTruthy();
    expect(within(row).getByText('4k reviews')).toBeTruthy();
    const star = within(row).getByText(STAR, { includeHiddenElements: true });
    expect(star).toHaveStyle({ color: lightColors.accent, fontFamily: Ionicons.getFontFamily() });
  });

  it('says "review" for one, and shows the MRP and % off under the rating', async () => {
    await open({ rating: { average: 5, count: 1 } });
    expect(screen.getByText('1 review')).toBeTruthy();
    expect(screen.getByText('5.0')).toBeTruthy();
    expect(screen.getByLabelText('MRP ₹3,999')).toBeTruthy();
    expect(screen.getByText('25% off')).toBeTruthy();
    expect(screen.getByText('₹2,999')).toBeTruthy();
  });

  it('strikes through no MRP, and shows no bare "% off", for a saving under 1%', async () => {
    // ₹996 against ₹1,000: 0.4% off.
    await open({
      variants: [{ id: 's', size: 'S', pricePaise: 99_600, mrpPaise: 100_000, inStock: true }],
      minPricePaise: 99_600,
    });
    expect(screen.getByText('₹996')).toBeTruthy();
    expect(screen.queryByText('₹1,000')).toBeNull();
    expect(screen.queryByLabelText(/^MRP/)).toBeNull();
    expect(screen.queryByText(/% off$/)).toBeNull();
  });

  it('shows 99% off, never 100%, when the price is a sliver of the MRP', async () => {
    // ₹4 against ₹1,000: 99.6% off.
    await open({
      variants: [{ id: 's', size: 'S', pricePaise: 400, mrpPaise: 100_000, inStock: true }],
      minPricePaise: 400,
    });
    expect(screen.getByLabelText('MRP ₹1,000')).toBeTruthy();
    expect(screen.getByText('99% off')).toBeTruthy();
    expect(screen.queryByText('100% off')).toBeNull();
    expect(screen.getByText('₹4')).toBeTruthy();
  });

  it('hides the rating row when Core has no rating, or no reviews to count', async () => {
    await open({ rating: null });
    expect(screen.queryByText('4.6')).toBeNull();
    expect(screen.queryByText(/reviews?$/)).toBeNull();
    expect(screen.queryByText(STAR, { includeHiddenElements: true })).toBeNull();
    // The prices stay.
    expect(screen.getByText('₹2,999')).toBeTruthy();

    await open({ rating: { average: 0, count: 0 } });
    expect(screen.queryByText(/reviews?$/)).toBeNull();
    expect(screen.queryByLabelText(/^Rated/)).toBeNull();

    // A product built without the field at all.
    const unrated: CardProduct = { ...jeans };
    delete unrated.rating;
    await render(
      <ProductCardFront
        product={unrated}
        pickedVariantId={null}
        onPickSize={onPickSize}
        onDetails={onDetails}
        interactive
      />,
    );
    expect(screen.queryByText(/reviews?$/)).toBeNull();
  });

  it('offers the Size guide only with a size chart and somewhere to open it', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Size guide' }));
    expect(onSizeGuide).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Size guide' })).toHaveProp(
      'accessibilityHint',
      'Shows the measurements of each size',
    );

    await open({ sizeChart: null });
    expect(screen.queryByRole('button', { name: 'Size guide' })).toBeNull();
    expect(screen.queryByText('Size guide')).toBeNull();

    await open({}, { onSizeGuide: undefined });
    expect(screen.queryByText('Size guide')).toBeNull();
  });

  it('keeps the size chips, the hint and the details button', async () => {
    await open({}, { pickedVariantId: 'm' });
    expect(screen.getByRole('button', { name: 'XS, sold out' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'M, selected' })).toBeTruthy();
    expect(screen.getByText('Size M picked · swipe up to add to bag')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    expect(onPickSize).toHaveBeenCalledWith('s');
    await fireEvent.press(screen.getByRole('button', { name: 'Flip card for details' }));
    expect(onDetails).toHaveBeenCalledTimes(1);
  });

  it('draws the short photo layout with the same chips, link, rating and prices', async () => {
    await open({}, { photoLayout: 'short' });
    expect(screen.getByRole('button', { name: 'Select S' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'XS, sold out' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Size guide' })).toBeTruthy();
    expect(screen.getByLabelText('Rated 4.6 from 4000 reviews')).toBeTruthy();
    expect(screen.getByLabelText('MRP ₹3,999')).toBeTruthy();
    expect(screen.getByText('25% off')).toBeTruthy();
    expect(screen.getByText('₹2,999')).toBeTruthy();
    expect(screen.queryByText('Kalki Studio')).toBeNull();
  });
});

/** Every colour in a host tree, by the node's place and the prop: `/0:View/2:Text style.color`. */
function coloursByPlace(tree: HostTree): Map<string, unknown> {
  const found = new Map<string, unknown>();
  const visit = (node: HostNode, path: string) => {
    Object.entries(styleOf(node)).forEach(([key, value]) => {
      if (/color$/i.test(key) && key !== 'shadowColor') found.set(`${path} style.${key}`, value);
    });
    for (const prop of ['color', 'colors', 'placeholderTextColor']) {
      if (node.props[prop] !== undefined) found.set(`${path} ${prop}`, JSON.stringify(node.props[prop]));
    }
    (node.children ?? []).forEach((child, i) => {
      if (typeof child !== 'string') visit(child, `${path}/${i}:${child.type}`);
    });
  };
  (Array.isArray(tree) ? tree : tree ? [tree] : []).forEach((node, i) => visit(node, `${i}:${node.type}`));
  return found;
}

describe('ProductCardFront in dark', () => {
  const ICON = (name: keyof typeof Ionicons.glyphMap) => glyph(Ionicons.glyphMap[name]);
  const photos = {
    images: [
      { url: 'https://img.example/p1.jpg', position: 0 },
      { url: 'https://img.example/p1b.jpg', position: 1 },
    ],
    shareUrl: 'https://www.shazlo.store/p/p1',
  };
  const ui = (photoLayout: 'full' | 'short' = 'full') => (
    <ProductCardFront
      product={{ ...jeans, ...photos }}
      pickedVariantId="m"
      onPickSize={onPickSize}
      onDetails={onDetails}
      onSizeGuide={onSizeGuide}
      interactive
      photoLayout={photoLayout}
    />
  );

  it('keeps the share and info icons, the picked size and the segments in the fixed ink', async () => {
    await renderInScheme(ui(), 'dark');
    const HIDDEN = { includeHiddenElements: true };
    expect(screen.getByText(ICON('arrow-redo'), HIDDEN)).toHaveStyle({ color: '#111111' });
    expect(screen.getByText(ICON('information-circle-outline'), HIDDEN)).toHaveStyle({ color: '#111111' });
    expect(screen.getByText('M')).toHaveStyle({ color: '#111111' });
    expect(screen.getByRole('button', { name: 'M, selected' })).toHaveStyle({ backgroundColor: '#FFFFFF' });
    const segments = screen.container.queryAll(
      (node) => node.type === 'View' && styleOf(node).height === 3 && styleOf(node).flex === 1,
    );
    expect(segments.map((node) => styleOf(node).backgroundColor)).toEqual([
      'rgba(17, 17, 17, 0.75)',
      'rgba(17, 17, 17, 0.16)',
    ]);
  });

  it.each(['full', 'short'] as const)(
    'draws the %s card front exactly as in light, but for the placeholder behind the photo',
    async (layout) => {
      const light = (await renderInScheme(ui(layout), 'light')).toJSON() as HostTree;
      const dark = (await renderInScheme(ui(layout), 'dark')).toJSON() as HostTree;
      expect(findLightOnlyColours(dark)).toEqual([]);

      const lightColours = coloursByPlace(light);
      const darkColours = coloursByPlace(dark);
      expect([...darkColours.keys()]).toEqual([...lightColours.keys()]);
      const changed = [...lightColours].filter(([place, value]) => darkColours.get(place) !== value);
      // Only the placeholder changes: #EDEDF0 behind a photo in light, #241D19 in dark.
      expect(changed.length).toBeGreaterThan(0);
      for (const [place, value] of changed) {
        expect({ place, value }).toEqual({ place: expect.stringMatching(/style\.backgroundColor$/), value: '#EDEDF0' });
        expect(darkColours.get(place)).toBe('#241D19');
      }
      // The photo's shade keeps its stops (the native gradient gets them processed).
      expect([...darkColours.values()]).toContain(
        JSON.stringify(lightWashes.photoShade.colors.map((colour) => processColor(colour))),
      );
    },
  );
});
