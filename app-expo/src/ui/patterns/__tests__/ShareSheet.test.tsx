import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking, Share } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import { ProductCardFront } from '../ProductCardFront';
import type { CardProduct } from '../productDisplay';

beforeAll(() => {
  initI18n();
});

const URL = 'https://www.shazlo.store/p/grey-muse-casual-shirt--p1';
const MESSAGE = `Grey Muse Casual Shirt on Shazlo: ${URL}`;

const product: CardProduct = {
  id: 'p1',
  title: 'Grey Muse Casual Shirt',
  brandName: 'Bonkers Corner',
  vendor: { name: 'Store' },
  images: [{ url: 'https://img.example/p1.jpg', position: 0 }],
  variants: [
    { id: 's', size: 'S', pricePaise: 179_900, mrpPaise: 239_900, inStock: true },
    { id: 'm', size: 'M', pricePaise: 199_900, mrpPaise: 239_900, inStock: true },
  ],
  minPricePaise: 179_900,
  buyable: true,
  externalUrl: null,
  shareUrl: URL,
};

const open = (overrides: Partial<CardProduct> = {}, interactive = true, pickedVariantId: string | null = null) =>
  render(
    <ProductCardFront
      product={{ ...product, ...overrides }}
      pickedVariantId={pickedVariantId}
      onPickSize={jest.fn()}
      onDetails={jest.fn()}
      interactive={interactive}
    />,
  );

async function openSheet() {
  await fireEvent.press(screen.getByRole('button', { name: 'Share' }));
}

let openURL: jest.SpyInstance;
let share: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
});

describe('Share', () => {
  it('shows the piece, its price for the size picked, its link and every way to share', async () => {
    await open({}, true, 'm');
    expect(screen.queryByText('shazlo.store/p/grey-muse-casual-shirt--p1')).toBeNull();
    await openSheet();
    expect(screen.getByRole('header', { name: 'Share' })).toBeTruthy();
    expect(screen.getAllByText('Grey Muse Casual Shirt').length).toBeGreaterThan(0);
    // On the card and in the sheet, both for the size picked (M), not the cheapest (S).
    expect(screen.getAllByText('₹1,999')).toHaveLength(2);
    expect(screen.getByText('shazlo.store/p/grey-muse-casual-shirt--p1')).toBeTruthy();
    for (const name of [
      'Share on WhatsApp',
      'Share on Instagram',
      'Share in a text message',
      'Copy link',
      'More ways to share',
    ]) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(
      screen.getByText(
        "Friends open it in the Shazlo app. If they don't have it yet, the link takes them to download it.",
      ),
    ).toBeTruthy();
  });

  it('opens WhatsApp with the message written, and closes', async () => {
    await open();
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Share on WhatsApp' }));
    expect(openURL).toHaveBeenCalledWith(`whatsapp://send?text=${encodeURIComponent(MESSAGE)}`);
    expect(share).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Share on WhatsApp' })).toBeNull();
  });

  it("falls back to Android's share sheet when WhatsApp is not installed", async () => {
    openURL.mockRejectedValue(new Error('No app'));
    await open();
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Share on WhatsApp' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: MESSAGE }));
  });

  it('writes a text message with the link', async () => {
    await open();
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Share in a text message' }));
    expect(openURL).toHaveBeenCalledWith(`sms:?body=${encodeURIComponent(MESSAGE)}`);
  });

  it("hands Instagram, Copy link and More to Android's share sheet; Copy link gives the link alone", async () => {
    await open();
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Share on Instagram' }));
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Copy link' }));
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'More ways to share' }));
    expect(share.mock.calls).toEqual([[{ message: MESSAGE }], [{ message: URL }], [{ message: MESSAGE }]]);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('closes without sharing', async () => {
    await open();
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('header', { name: 'Share' })).toBeNull();
    expect(share).not.toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('offers no Share without a link, or on a card that takes no taps', async () => {
    await open({ shareUrl: null });
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    screen.unmount();
    await open({}, false);
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });
});
