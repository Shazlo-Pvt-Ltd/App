import Ionicons from '@expo/vector-icons/Ionicons';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { MIN_TOUCH_TARGET_DP } from '../../../ui';
import { FilterBar, type FilterBarProps } from '../components/FilterBar';
import type { FilterSection } from '../domain/filters';

beforeAll(() => {
  initI18n();
});

/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);

const onOpen = jest.fn();

beforeEach(() => {
  onOpen.mockClear();
});

const NONE: ReadonlySet<FilterSection> = new Set();

/** A control's hitSlop as the row sets it. */
interface Slop {
  top: number;
  bottom: number;
  left?: number;
  right?: number;
}

const draw = (props: Partial<FilterBarProps> = {}) =>
  render(<FilterBar active={NONE} anyActive={false} onOpen={onOpen} {...props} />);

/** The accessible names of the row's buttons, in the order a screen reader meets them. */
const buttons = () => screen.getAllByRole('button').map((button) => button.props.accessibilityLabel as string);
const selected = (name: string) => screen.getByRole('button', { name }).props.accessibilityState.selected as boolean;

describe('FilterBar', () => {
  it('shows the Filter button, then Shops, Price, Product and Colour, in that order', async () => {
    await draw();
    expect(buttons()).toEqual(['Filters', 'Shops', 'Price', 'Product', 'Colour']);
    for (const label of ['Shops', 'Price', 'Product', 'Colour']) expect(screen.getByText(label)).toBeTruthy();
  });

  it('has no Size pill until Core has a size filter', async () => {
    await draw();
    expect(screen.queryByRole('button', { name: 'Size' })).toBeNull();
    expect(screen.queryByText('Size')).toBeNull();
  });

  it('opens Filters at the top from the Filter button, and at its section from each pill', async () => {
    await draw();
    for (const name of ['Filters', 'Shops', 'Price', 'Product', 'Colour']) {
      await fireEvent.press(screen.getByRole('button', { name }));
    }
    expect(onOpen.mock.calls).toEqual([['all'], ['brand'], ['price'], ['category'], ['color']]);
  });

  it('leaves Shops out of a store deck', async () => {
    await draw({ hideBrand: true });
    expect(buttons()).toEqual(['Filters', 'Price', 'Product', 'Colour']);
  });

  it('draws the design: white pills at 86%, 32 high with 16 corners, the 14/500 ink label', async () => {
    await draw();
    expect(screen.getByTestId('filter-button')).toHaveStyle({
      width: 40,
      height: 32,
      borderRadius: 16,
      backgroundColor: lightColors.filterPill,
      borderColor: lightColors.pillBorder,
    });
    expect(screen.getByTestId('filter-pill-price')).toHaveStyle({
      height: 32,
      borderRadius: 16,
      backgroundColor: lightColors.filterPill,
      borderWidth: 1,
      borderColor: lightColors.pillBorder,
      // 14 in from each side, less the border drawn inside.
      paddingHorizontal: 13,
    });
    expect(screen.getByText('Price')).toHaveStyle({ fontSize: 14, color: lightColors.textPrimary });
  });

  it('gives an active pill the selected-chip look and says it is selected', async () => {
    await draw({ active: new Set<FilterSection>(['price', 'color']), anyActive: true });
    expect(selected('Price')).toBe(true);
    expect(selected('Colour')).toBe(true);
    expect(selected('Shops')).toBe(false);
    expect(selected('Product')).toBe(false);
    expect(screen.getByTestId('filter-pill-price')).toHaveStyle({
      backgroundColor: lightColors.brandSoft,
      borderWidth: 1.5,
      borderColor: lightColors.brand,
      paddingHorizontal: 12.5,
    });
    expect(screen.getByText('Price')).toHaveStyle({ color: lightColors.textBrand });
    expect(screen.getByTestId('filter-pill-brand')).toHaveStyle({ backgroundColor: lightColors.filterPill });
  });

  it('marks the Filter button while any filter is in use', async () => {
    const view = await draw();
    expect(selected('Filters')).toBe(false);
    await view.rerender(<FilterBar active={new Set<FilterSection>(['category'])} anyActive onOpen={onOpen} />);
    expect(selected('Filters')).toBe(true);
    expect(screen.getByTestId('filter-button')).toHaveStyle({ backgroundColor: lightColors.brandSoft });
  });

  it('gives every control a 48 touch area that stays inside the scrolling row', async () => {
    await draw();
    const row = screen.getByTestId('filter-bar');
    // Android takes no touch outside a scroll view, so it is as high as the touch areas.
    expect(row).toHaveStyle({ height: MIN_TOUCH_TARGET_DP });
    const button = screen.getByTestId('filter-button');
    const { top, bottom, left, right } = button.props.hitSlop as Slop;
    expect(32 + top + bottom).toBe(MIN_TOUCH_TARGET_DP);
    expect(40 + (left ?? 0) + (right ?? 0)).toBe(MIN_TOUCH_TARGET_DP);
    for (const section of ['brand', 'price', 'category', 'color']) {
      const slop = screen.getByTestId(`filter-pill-${section}`).props.hitSlop as Slop;
      expect(32 + slop.top + slop.bottom).toBe(MIN_TOUCH_TARGET_DP);
    }
  });

  describe('in each theme (S-10, S-16 selected-chip look)', () => {
    const HIDDEN = { includeHiddenElements: true };
    const filterIcon = () => screen.getByText(glyph(Ionicons.glyphMap['options-outline']), HIDDEN);
    const ui = (active: ReadonlySet<FilterSection> = NONE) => (
      <FilterBar active={active} anyActive={active.size > 0} onOpen={onOpen} />
    );
    const SOME: ReadonlySet<FilterSection> = new Set<FilterSection>(['price']);

    it('draws idle pills #1A1512 with a #2E2622 border and a paper label, the divider #3A302A', async () => {
      const result = await renderInScheme(ui(), 'dark');
      for (const id of ['filter-button', 'filter-pill-brand', 'filter-pill-price']) {
        expect(screen.getByTestId(id)).toHaveStyle({
          backgroundColor: '#1A1512',
          borderColor: '#2E2622',
          borderWidth: 1,
        });
      }
      expect(screen.getByText('Price')).toHaveStyle({ color: '#FFFCE3' });
      expect(filterIcon()).toHaveStyle({ color: '#FFFCE3' });
      expect(screen.getByTestId('filter-divider')).toHaveStyle({ backgroundColor: '#3A302A' });
      expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
      expect(await findUnchangedColours(ui())).toEqual([]);
    });

    it('draws an active pill #241D19 with a #FAB62A border and a paper label', async () => {
      const result = await renderInScheme(ui(SOME), 'dark');
      expect(screen.getByTestId('filter-pill-price')).toHaveStyle({
        backgroundColor: '#241D19',
        borderColor: '#FAB62A',
        borderWidth: 1.5,
      });
      expect(screen.getByText('Price')).toHaveStyle({ color: '#FFFCE3' });
      expect(screen.getByTestId('filter-button')).toHaveStyle({ backgroundColor: '#241D19', borderColor: '#FAB62A' });
      expect(filterIcon()).toHaveStyle({ color: '#FFFCE3' });
      expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
      expect(await findUnchangedColours(ui(SOME))).toEqual([]);
    });

    it('keeps light: white at 86% with a transparent border, the active border #143A5E', async () => {
      await renderInScheme(ui(SOME), 'light');
      expect(screen.getByTestId('filter-pill-brand')).toHaveStyle({
        backgroundColor: 'rgba(255, 255, 255, 0.86)',
        borderColor: 'transparent',
      });
      expect(screen.getByTestId('filter-pill-price')).toHaveStyle({
        backgroundColor: '#E7EFF6',
        borderColor: '#143A5E',
      });
      expect(screen.getByTestId('filter-divider')).toHaveStyle({ backgroundColor: 'rgba(17, 17, 17, 0.2)' });
    });
  });
});
