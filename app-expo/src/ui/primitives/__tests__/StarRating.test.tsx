import Ionicons from '@expo/vector-icons/Ionicons';
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { StarRating } from '../StarRating';

const onChange = jest.fn<void, [number]>();
const starLabel = (stars: number) => (stars === 1 ? '1 star' : `${stars} stars`);
/** The filled star glyph, which is hidden from screen readers. */
const code = Ionicons.glyphMap.star;
const STAR = typeof code === 'number' ? String.fromCodePoint(code) : code;
const HIDDEN = { includeHiddenElements: true };

beforeEach(() => {
  onChange.mockClear();
});

const open = (value: number) =>
  render(
    <StarRating value={value} onChange={onChange} accessibilityLabel="How is Shazlo so far?" starLabel={starLabel} />,
  );

/** The row: a radio group, not itself focusable, so a screen reader still reaches each star. */
const row = () => screen.getByLabelText('How is Shazlo so far?');
const star = (stars: number) => screen.getByRole('radio', { name: starLabel(stars) });
const glyphOf = (stars: number) => within(star(stars)).getByText(STAR, HIDDEN);

describe('StarRating', () => {
  it('is a named group of five radios, each named by starLabel', async () => {
    await open(0);
    expect(row().props.accessibilityRole).toBe('radiogroup');
    expect(screen.getAllByRole('radio').map((radio) => radio.props.accessibilityLabel)).toEqual([
      '1 star',
      '2 stars',
      '3 stars',
      '4 stars',
      '5 stars',
    ]);
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
  });

  it('calls back with 4 when the fourth star is pressed', async () => {
    await open(2);
    await fireEvent.press(star(4));
    expect(onChange).toHaveBeenCalledWith(4);
  });

  it('lights stars 1 to 4 in amber and leaves 5 grey at a rating of 4, all the same filled star', async () => {
    await open(4);
    for (const stars of [1, 2, 3, 4]) {
      expect(glyphOf(stars)).toHaveStyle({ fontSize: 26, color: lightColors.accent });
    }
    expect(glyphOf(5)).toHaveStyle({ fontSize: 26, color: lightColors.chipBorder });
    expect(star(4)).toBeChecked();
    expect(star(3)).not.toBeChecked();
  });

  it('keeps the rating when the current star is pressed again', async () => {
    await open(4);
    await fireEvent.press(star(4));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('puts each star in a 46 box, 10 apart, with a 48 touch target', async () => {
    await open(0);
    expect(row()).toHaveStyle({
      flexDirection: 'row',
      gap: 10,
    });
    expect(star(1)).toHaveStyle({ width: 46, height: 46 });
    expect(star(1).props.hitSlop).toEqual({ top: 1, bottom: 1, left: 1, right: 1 });
    // The slop reaches past the row; a row that clipped would cut the target back to 46 on Android.
    expect(row()).not.toHaveStyle({ overflow: 'hidden' });
  });
});

describe('StarRating in dark', () => {
  const ui = (
    <StarRating value={4} onChange={onChange} accessibilityLabel="How is Shazlo so far?" starLabel={starLabel} />
  );

  it('fills the rated stars amber and leaves the rest #4A3F37', async () => {
    const result = await renderInScheme(ui, 'dark');
    for (const stars of [1, 2, 3, 4]) expect(glyphOf(stars)).toHaveStyle({ color: '#FAB62A' });
    expect(glyphOf(5)).toHaveStyle({ color: '#4A3F37' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    // Amber is the same in both themes, so the sweep allows it by default; the empty star must change.
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
