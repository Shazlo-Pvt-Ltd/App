import { fireEvent, render, screen, within } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { findLightOnlyColours, findUnchangedColours, renderInScheme, type HostTree } from '../../../test/theme';
import type { CardProduct } from '../productDisplay';
import { SizesSheet, type SizesSheetProps } from '../SizesSheet';

beforeAll(() => {
  initI18n();
});

function product(id: string, title: string, variants: CardProduct['variants']): CardProduct {
  return {
    id,
    title,
    brandName: 'Kalki Studio',
    vendor: { name: 'Kalki Studio' },
    images: [{ url: `https://img.example/${id}.jpg`, position: 0 }],
    variants,
    minPricePaise: Math.min(...variants.map((variant) => variant.pricePaise)),
    buyable: true,
    externalUrl: null,
    shareUrl: null,
  };
}

const kurta = product('p1', 'Ajrakh Block-Print Kurta', [
  { id: 'p1-s', size: 'S', pricePaise: 179_900, mrpPaise: 239_900, inStock: true },
  { id: 'p1-m', size: 'M', pricePaise: 199_900, mrpPaise: 239_900, inStock: true },
  { id: 'p1-l', size: 'L', pricePaise: 199_900, mrpPaise: 239_900, inStock: false },
]);
const anarkali = product('p2', 'Chanderi Anarkali', [
  { id: 'p2-s', size: 'S', pricePaise: 155_000, mrpPaise: 155_000, inStock: true },
  { id: 'p2-m', size: 'M', pricePaise: 155_000, mrpPaise: 155_000, inStock: true },
]);

const PRICES = new Map([kurta, anarkali].flatMap((piece) => piece.variants.map((v) => [v.id, v.pricePaise])));

const onAdd = jest.fn();
const onCancel = jest.fn();

beforeEach(() => {
  onAdd.mockClear();
  onCancel.mockClear();
});

const sheet = (props: Partial<SizesSheetProps> = {}) => (
  <SizesSheet pieces={[kurta, anarkali]} total={2} onCancel={onCancel} onAdd={onAdd} {...props} />
);

/** The size chip `name` of one piece, in the group named for it (a group is not focusable itself). */
const chip = (title: string, name: string) =>
  within(screen.getByLabelText(`Size for ${title}`)).getByRole('radio', { name });

describe('SizesSheet', () => {
  it('asks a size for every piece and keeps Add off until each has one', async () => {
    await render(sheet());
    expect(screen.getByRole('header', { name: 'Pick sizes' })).toBeTruthy();
    expect(screen.getByText('These come in more than one size.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add 2 to bag' })).toBeDisabled();

    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select M'));
    expect(chip('Ajrakh Block-Print Kurta', 'Select M')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Add 2 to bag' })).toBeDisabled();

    await fireEvent.press(chip('Chanderi Anarkali', 'Select S'));
    expect(screen.getByRole('button', { name: 'Add 2 to bag' })).toBeEnabled();
  });

  it('adds one variant per piece, in the order of the pieces', async () => {
    await render(sheet());
    await fireEvent.press(chip('Chanderi Anarkali', 'Select M'));
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select S'));
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select M'));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag' }));
    expect(onAdd).toHaveBeenCalledWith(['p1-m', 'p2-m']);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows the money total for the sizes picked once every piece has one', async () => {
    const totalPaise = jest.fn((ids: string[]) => ids.reduce((sum, id) => sum + (PRICES.get(id) ?? 0), 0));
    await render(sheet({ totalPaise }));
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select M'));
    expect(screen.getByRole('button', { name: 'Add 2 to bag' })).toBeDisabled();
    expect(totalPaise).not.toHaveBeenCalled();

    await fireEvent.press(chip('Chanderi Anarkali', 'Select S'));
    expect(totalPaise).toHaveBeenLastCalledWith(['p1-m', 'p2-s']);
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag · ₹3,549' }));
    expect(onAdd).toHaveBeenCalledWith(['p1-m', 'p2-s']);
  });

  it('shows the count alone when there is no total', async () => {
    await render(sheet({ totalPaise: () => null, pieces: [kurta], total: 1 }));
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select S'));
    expect(screen.getByRole('button', { name: 'Add 1 to bag' })).toBeEnabled();
  });

  it('will not pick a size that is sold out or already in the bag', async () => {
    await render(sheet({ pieces: [kurta], total: 1, disabledVariantIds: new Set(['p1-m']) }));
    const sold = chip('Ajrakh Block-Print Kurta', 'L, sold out');
    const held = chip('Ajrakh Block-Print Kurta', 'M, in your bag');
    expect(sold).toBeDisabled();
    expect(held).toBeDisabled();
    expect(screen.getByText('In your bag')).toBeTruthy();

    await fireEvent.press(held);
    await fireEvent.press(sold);
    expect(held).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Add 1 to bag' })).toBeDisabled();

    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select S'));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 1 to bag' }));
    expect(onAdd).toHaveBeenCalledWith(['p1-s']);
  });

  it('drops a pick whose size has since gone in the bag', async () => {
    await render(sheet({ pieces: [kurta], total: 1 }));
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select M'));
    expect(screen.getByRole('button', { name: 'Add 1 to bag' })).toBeEnabled();
    await screen.rerender(sheet({ pieces: [kurta], total: 1, disabledVariantIds: new Set(['p1-m']) }));
    expect(screen.getByRole('button', { name: 'Add 1 to bag' })).toBeDisabled();
  });

  it('clears the picks on Cancel', async () => {
    await render(sheet());
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select M'));
    await fireEvent.press(chip('Chanderi Anarkali', 'Select S'));
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onAdd).not.toHaveBeenCalled();

    // The caller hides the sheet, then asks again.
    await screen.rerender(sheet({ pieces: null }));
    expect(screen.queryByRole('header', { name: 'Pick sizes' })).toBeNull();
    await screen.rerender(sheet());
    expect(chip('Ajrakh Block-Print Kurta', 'Select M')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Add 2 to bag' })).toBeDisabled();
  });

  it('cancels on a tap outside the sheet, clearing the picks', async () => {
    await render(sheet());
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select M'));
    await fireEvent.press(screen.getByTestId('sizes-sheet-scrim', { includeHiddenElements: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(chip('Ajrakh Block-Print Kurta', 'Select M')).not.toBeChecked();
  });

  it('shows nothing without pieces', async () => {
    await render(sheet({ pieces: null }));
    expect(screen.queryByRole('header', { name: 'Pick sizes' })).toBeNull();
  });
});

describe('SizesSheet in dark', () => {
  it('draws the chips #1A1512 with a #4A3F37 border, and the picked one #241D19 with an amber ring', async () => {
    const result = await renderInScheme(sheet(), 'dark');
    await fireEvent.press(chip('Ajrakh Block-Print Kurta', 'Select M'));
    expect(chip('Ajrakh Block-Print Kurta', 'Select S')).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(chip('Ajrakh Block-Print Kurta', 'Select M')).toHaveStyle({
      backgroundColor: '#241D19',
      borderColor: '#FAB62A',
    });
    expect(within(chip('Ajrakh Block-Print Kurta', 'Select M')).getByText('M')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByTestId('sizes-sheet')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(sheet())).toEqual([]);
  });
});
