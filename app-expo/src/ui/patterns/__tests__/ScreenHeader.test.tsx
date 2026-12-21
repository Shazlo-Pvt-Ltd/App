import Ionicons from '@expo/vector-icons/Ionicons';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import { Icon } from '../../primitives/Icon';
import { typography } from '../../tokens';
import { ScreenHeader, type ScreenHeaderProps } from '../ScreenHeader';

beforeAll(() => {
  initI18n();
});

const draw = (props: Partial<ScreenHeaderProps> = {}) =>
  render(<ScreenHeader title="Diwali looks" onBack={jest.fn()} {...props} />);

/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);
/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };

/** The box that places the title: its parent, since the title itself is the header text. */
const titleBox = () => screen.getByRole('header', { name: 'Diwali looks' }).parent;

describe('ScreenHeader', () => {
  it('shows the title as a header, 24/700 at x56 and y22 by default', async () => {
    await draw();
    const title = screen.getByRole('header', { name: 'Diwali looks' });
    expect(title).toHaveStyle({ fontSize: 24, fontFamily: typography.title.fontFamily });
    expect(title.props.numberOfLines).toBe(1);
    expect(titleBox()).toHaveStyle({ marginTop: 22, marginLeft: 56, marginRight: 16 });
  });

  it('goes back with a 24 chevron in a 40 box at (8,18) with a 48 touch target', async () => {
    const onBack = jest.fn();
    await draw({ onBack });
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveStyle({ position: 'absolute', left: 8, top: 18, width: 40, height: 40 });
    expect(back.props.hitSlop).toBe(4);
    expect(screen.getByText(glyph(Ionicons.glyphMap['chevron-back']), HIDDEN)).toHaveStyle({ fontSize: 24 });
    await fireEvent.press(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('closes instead, with an X named Close', async () => {
    const onBack = jest.fn();
    await draw({ onBack, dismiss: 'close' });
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getByText(glyph(Ionicons.glyphMap.close), HIDDEN)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('takes a back label of its own for screen readers', async () => {
    await draw({ backLabel: 'Back to bag' });
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to bag' })).toBeTruthy();
  });

  it('puts a card title 18/600 at x46 with the back box at top 16', async () => {
    await draw({ titleVariant: 'cardTitle' });
    expect(screen.getByRole('button', { name: 'Back' })).toHaveStyle({ top: 16, left: 8 });
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toHaveStyle({ fontSize: 18 });
    expect(titleBox()).toHaveStyle({ marginTop: 22, marginLeft: 46 });
  });

  it.each([
    ['headline', 28, 56],
    ['headlineSmall', 26, 56],
    ['pageTitle', 22, 52],
  ] as const)('puts a %s title (%i) at x%i', async (titleVariant, fontSize, x) => {
    await draw({ titleVariant });
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toHaveStyle({ fontSize });
    expect(titleBox()).toHaveStyle({ marginLeft: x });
  });

  it('takes a top offset of its own', async () => {
    await draw({ topOffset: 24 });
    expect(screen.getByRole('button', { name: 'Back' })).toHaveStyle({ top: 24 });
  });

  it('holds a right control in a 40 box 20 from the right, and keeps the title clear of it', async () => {
    const onMore = jest.fn();
    await draw({
      right: (
        <Pressable accessibilityRole="button" accessibilityLabel="More options" onPress={onMore}>
          <Icon name="more" />
        </Pressable>
      ),
    });
    const more = screen.getByRole('button', { name: 'More options' });
    expect(more.parent).toHaveStyle({ position: 'absolute', right: 20, top: 18, width: 40, height: 40 });
    expect(titleBox()).toHaveStyle({ marginRight: 68 });
    await fireEvent.press(more);
    expect(onMore).toHaveBeenCalledTimes(1);
  });

  it('takes a right inset of its own', async () => {
    await draw({ right: <Icon name="more" testID="more" />, rightInset: 12 });
    expect(screen.getByTestId('more', HIDDEN).parent).toHaveStyle({ right: 12 });
  });
});
