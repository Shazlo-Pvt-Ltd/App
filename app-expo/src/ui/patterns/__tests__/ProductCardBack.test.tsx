import { screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  renderInScheme,
  styleOf,
  type HostTree,
} from '../../../test/theme';
import { ProductCardBack } from '../ProductCardBack';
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
  variants: [{ id: 'm', size: 'M', pricePaise: 319_900, mrpPaise: 399_900, inStock: true }],
  minPricePaise: 319_900,
  buyable: true,
  shareUrl: null,
};

const ui = (
  <ProductCardBack product={jeans} pickedVariantId="m" onFlipBack={jest.fn()}>
    <Text>Description and material</Text>
  </ProductCardBack>
);

/** The header holds the title; the card holds the header. */
const header = () => screen.getByRole('header', { name: 'Mid Rise Barrel Jeans' }).parent!;

describe('ProductCardBack in each theme', () => {
  it('draws the dark card #1A1512, the title paper, the price #D9CFC2 and the header line #2E2622', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(header().parent).toHaveStyle({ backgroundColor: '#1A1512', borderRadius: 22 });
    // The shadow keeps its ink: a shadow that turned light would glow.
    expect(styleOf(header().parent!).shadowColor).toBe('#111111');
    expect(header()).toHaveStyle({ borderBottomWidth: 1, borderBottomColor: '#2E2622' });
    expect(screen.getByRole('header', { name: 'Mid Rise Barrel Jeans' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('₹3,199')).toHaveStyle({ color: '#D9CFC2' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });

  it('fills the card, so nothing behind it shows under the details', async () => {
    await renderInScheme(ui, 'light');
    expect(header().parent).toHaveStyle({ flex: 1 });
    expect(styleOf(header().parent!).maxHeight).toBeUndefined();
  });

  it('strikes the MRP through and gives the % off beside the selling price', async () => {
    await renderInScheme(ui, 'light');
    expect(screen.getByText('₹3,199')).toBeTruthy();
    expect(screen.getByText('₹3,999')).toHaveStyle({ textDecorationLine: 'line-through' });
    expect(screen.getByText('20% off')).toHaveStyle({ color: '#B7791F' });
  });

  it('shows the price alone when there is no discount', async () => {
    const full = {
      ...jeans,
      variants: [{ id: 'm', size: 'M', pricePaise: 319_900, mrpPaise: 319_900, inStock: true }],
    };
    await renderInScheme(
      <ProductCardBack product={full} pickedVariantId="m" onFlipBack={jest.fn()}>
        <Text>Description and material</Text>
      </ProductCardBack>,
      'light',
    );
    expect(screen.getAllByText('₹3,199')).toHaveLength(1);
    expect(screen.queryByText(/% off/)).toBeNull();
  });

  it('gives the rating and the number of reviews in the header', async () => {
    await renderInScheme(
      <ProductCardBack
        product={{ ...jeans, rating: { average: 4.4, count: 12 } }}
        pickedVariantId="m"
        onFlipBack={jest.fn()}
      >
        <Text>Description and material</Text>
      </ProductCardBack>,
      'light',
    );
    expect(screen.getByLabelText('Rated 4.4 from 12 reviews')).toBeTruthy();
    expect(screen.getByText('12 reviews')).toBeTruthy();
  });

  it('keeps the light card white with ink and grey text', async () => {
    await renderInScheme(ui, 'light');
    expect(header().parent).toHaveStyle({ backgroundColor: '#FFFFFF' });
    expect(screen.getByRole('header', { name: 'Mid Rise Barrel Jeans' })).toHaveStyle({ color: '#111111' });
    expect(screen.getByText('₹3,199')).toHaveStyle({ color: '#4A4A50' });
    expect(header()).toHaveStyle({ borderBottomColor: '#EFEFF2' });
  });
});
