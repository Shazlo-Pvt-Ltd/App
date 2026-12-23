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
  externalUrl: null,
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

  it('keeps the light card white with ink and grey text', async () => {
    await renderInScheme(ui, 'light');
    expect(header().parent).toHaveStyle({ backgroundColor: '#FFFFFF' });
    expect(screen.getByRole('header', { name: 'Mid Rise Barrel Jeans' })).toHaveStyle({ color: '#111111' });
    expect(screen.getByText('₹3,199')).toHaveStyle({ color: '#4A4A50' });
    expect(header()).toHaveStyle({ borderBottomColor: '#EFEFF2' });
  });
});
