import Ionicons from '@expo/vector-icons/Ionicons';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking, Share } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import { findLightOnlyColours, findUnchangedColours, renderInScheme, type HostTree } from '../../../test/theme';
import { ProductCardFront } from '../ProductCardFront';
import type { CardProduct } from '../productDisplay';
import { ShareSheet } from '../ShareSheet';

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

  it('shows no discount under 1% in the sheet, as on the card', async () => {
    await open({
      variants: [{ id: 's', size: 'S', pricePaise: 99_600, mrpPaise: 100_000, inStock: true }],
      minPricePaise: 99_600,
    });
    await openSheet();
    expect(screen.getByRole('header', { name: 'Share' })).toBeTruthy();
    expect(screen.queryByText('₹1,000')).toBeNull();
    expect(screen.queryByText(/% off$/)).toBeNull();
  });

  it('never shows 100% off in the sheet: a price of a few paise reads 99% off, as on the card', async () => {
    await open({
      variants: [{ id: 's', size: 'S', pricePaise: 400, mrpPaise: 100_000, inStock: true }],
      minPricePaise: 400,
    });
    await openSheet();
    // On the card and in the sheet.
    expect(screen.getAllByText('99% off')).toHaveLength(2);
    expect(screen.queryByText('100% off')).toBeNull();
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

  it('closes on a tap outside the sheet, and names the sheet for screen readers', async () => {
    await open();
    await openSheet();
    expect(screen.getByLabelText('Share this item').props.accessibilityViewIsModal).toBe(true);
    await fireEvent.press(screen.getByTestId('share-sheet-scrim', { includeHiddenElements: true }));
    expect(screen.queryByRole('header', { name: 'Share' })).toBeNull();
    expect(share).not.toHaveBeenCalled();
  });

  it('offers no Share without a link, or on a card that takes no taps', async () => {
    await open({ shareUrl: null });
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    await screen.unmount();
    await open({}, false);
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });
});

describe('Share in dark', () => {
  const HIDDEN = { includeHiddenElements: true };
  const ui = <ShareSheet product={product} url={URL} pickedVariantId="m" visible onClose={jest.fn()} />;

  it('draws the sheet #1A1512, the icons paper, the tiles #241D19 and the % off amber', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(screen.getByTestId('share-sheet')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(screen.getByRole('header', { name: 'Share' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('16% off')).toHaveStyle({ color: '#FAB62A' });
    const whatsapp = screen.getByRole('button', { name: 'Share on WhatsApp' });
    const tile = whatsapp.children[0];
    if (tile === undefined || typeof tile === 'string') throw new Error('no tile');
    expect(tile).toHaveStyle({ backgroundColor: '#241D19' });
    const code = Ionicons.glyphMap['logo-whatsapp'];
    expect(screen.getByText(typeof code === 'number' ? String.fromCodePoint(code) : code, HIDDEN)).toHaveStyle({
      color: '#FFFCE3',
    });
    const close = Ionicons.glyphMap.close;
    expect(screen.getByText(typeof close === 'number' ? String.fromCodePoint(close) : close, HIDDEN)).toHaveStyle({
      color: '#FFFCE3',
    });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    // The % off is amber in both themes, so the sweep allows it by default.
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
