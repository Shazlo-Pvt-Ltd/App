import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Text } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import { FlippableProductCard, type FlippableProductCardProps } from '../FlippableProductCard';
import type { CardFace, CardProduct } from '../productDisplay';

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
    { id: 's', size: 'S', pricePaise: 299_900, mrpPaise: 399_900, inStock: true },
    { id: 'm', size: 'M', pricePaise: 319_900, mrpPaise: 399_900, inStock: true },
  ],
  minPricePaise: 299_900,
  buyable: true,
  externalUrl: null,
  shareUrl: null,
  rating: { average: 4.6, count: 4000 },
  sizeChart: {
    sizeGroup: 'bottoms',
    unit: 'cm',
    columns: ['waist', 'hip'],
    rows: [{ size: 'S', values: [68, 92] }],
    photoUrl: null,
  },
};

const DETAILS = 'Description and material';
const details = <Text>{DETAILS}</Text>;
const onFace = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
});

/** A caller that keeps the face, as SwipeDeck and the card screens do. */
function FaceCaller(props: Partial<FlippableProductCardProps>) {
  const [face, setFace] = useState<CardFace>('front');
  return (
    <FlippableProductCard
      product={jeans}
      pickedVariantId="m"
      onPickSize={jest.fn()}
      face={face}
      onFace={(next) => {
        onFace(next);
        setFace(next);
      }}
      details={details}
      {...props}
    />
  );
}

const detailsButton = () => screen.getByRole('button', { name: 'Flip card for details' });
const sizeGuideLink = () => screen.getByRole('button', { name: 'Size guide' });

describe('FlippableProductCard with faces', () => {
  it('turns to the details on (i), and back to the front on Close', async () => {
    await render(<FaceCaller />);
    await fireEvent.press(detailsButton());
    expect(onFace).toHaveBeenLastCalledWith('details');
    expect(screen.getByText(DETAILS)).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Mid Rise Barrel Jeans' })).toBeTruthy();
    // The back shows the price of the size picked, alone (S-12).
    expect(screen.getByText('₹3,199')).toBeTruthy();
    expect(screen.queryByText('20% off')).toBeNull();
    expect(screen.queryByText('Kalki Studio')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Flip back to photo' }));
    expect(onFace).toHaveBeenLastCalledWith('front');
    expect(screen.queryByText(DETAILS)).toBeNull();
    expect(detailsButton()).toBeTruthy();
  });

  it('turns to the size guide on its link, and back to the front on Close', async () => {
    await render(<FaceCaller />);
    await fireEvent.press(sizeGuideLink());
    expect(onFace).toHaveBeenLastCalledWith('sizeGuide');
    expect(screen.getByRole('header', { name: 'Size guide' })).toBeTruthy();
    expect(screen.getByText('Mid Rise Barrel Jeans · in cm')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onFace).toHaveBeenLastCalledWith('front');
    expect(screen.queryByRole('header', { name: 'Size guide' })).toBeNull();
    expect(sizeGuideLink()).toBeTruthy();
  });

  it('shows the face it is given, and the front for a size guide with no chart', async () => {
    await render(
      <FlippableProductCard
        product={jeans}
        pickedVariantId={null}
        onPickSize={jest.fn()}
        face="sizeGuide"
        onFace={onFace}
        details={details}
      />,
    );
    expect(screen.getByRole('header', { name: 'Size guide' })).toBeTruthy();

    await render(
      <FlippableProductCard
        product={{ ...jeans, sizeChart: null }}
        pickedVariantId={null}
        onPickSize={jest.fn()}
        face="sizeGuide"
        onFace={onFace}
        details={details}
      />,
    );
    expect(screen.queryByRole('header', { name: 'Size guide' })).toBeNull();
    expect(detailsButton()).toBeTruthy();
  });

  it('offers no Size guide for a product with no chart', async () => {
    await render(
      <FlippableProductCard
        product={{ ...jeans, sizeChart: null }}
        pickedVariantId={null}
        onPickSize={jest.fn()}
        face="front"
        onFace={onFace}
        details={details}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Size guide' })).toBeNull();
    expect(detailsButton()).toBeTruthy();
  });
});
