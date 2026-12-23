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
import { MysteryCoinsSheet } from '../components/MysteryCoinsSheet';

const onClose = jest.fn();

beforeAll(() => {
  initI18n();
});

/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);

beforeEach(() => {
  onClose.mockClear();
});

const BODY = 'You receive coins on the swipes you do and how well you make closets.';

const open = (visible = true) => render(<MysteryCoinsSheet visible={visible} onClose={onClose} />);

type Element = ReturnType<typeof screen.getByTestId>;

const scrim = () => screen.getByTestId('mystery-coins-sheet-scrim', { includeHiddenElements: true });

/** The Modal around the sheet, which receives Android's Back as `requestClose`. */
function modal(): Element {
  let node: Element | null = screen.getByTestId('mystery-coins-sheet');
  while (node && node.type !== 'Modal') node = node.parent;
  if (!node) throw new Error('No Modal around the sheet');
  return node;
}

describe('MysteryCoinsSheet', () => {
  it('shows the title, COMING SOON, the body, both tiles and Got it', async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Mystery coins' })).toBeTruthy();
    expect(screen.getByLabelText('Mystery coins')).toBeTruthy();
    expect(screen.getByText('COMING SOON')).toBeTruthy();
    expect(screen.getByText(BODY)).toBeTruthy();
    expect(screen.getByText('Swipe')).toBeTruthy();
    expect(screen.getByText('Every swipe counts')).toBeTruthy();
    expect(screen.getByText('Build closets')).toBeTruthy();
    expect(screen.getByText('Better closets, more coins')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Got it' })).toBeTruthy();
  });

  it('closes on Got it', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Got it' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on a tap on the scrim', async () => {
    await open();
    await fireEvent.press(scrim());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Android's Back", async () => {
    await open();
    await fireEvent(modal(), 'requestClose');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing while not visible', async () => {
    await open(false);
    expect(screen.queryByText('Mystery coins')).toBeNull();
    expect(screen.queryByText('COMING SOON')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Got it' })).toBeNull();
  });

  it('draws the design: the gold halo, the navy chip, the grey tiles', async () => {
    await open();
    expect(screen.getByTestId('mystery-coins-halo')).toHaveStyle({
      width: 120,
      height: 120,
      borderRadius: 60,
      backgroundColor: lightColors.viewerSoft,
    });
    expect(screen.getByTestId('mystery-coins-chip')).toHaveStyle({
      minWidth: 118,
      minHeight: 22,
      borderRadius: 11,
      backgroundColor: lightColors.soonChip,
    });
    expect(screen.getByText('COMING SOON')).toHaveStyle({
      color: lightColors.soonChipText,
      fontSize: 12,
      letterSpacing: 0.4,
    });
    expect(screen.getByRole('header', { name: 'Mystery coins' })).toHaveStyle({
      fontSize: 26,
      lineHeight: 31,
      letterSpacing: -0.5,
      textAlign: 'center',
    });
    expect(screen.getByText(BODY)).toHaveStyle({ color: lightColors.textSecondary, lineHeight: 22.5, maxWidth: 300 });
    for (const id of ['mystery-coins-tile-heart', 'mystery-coins-tile-bookmark']) {
      expect(screen.getByTestId(id)).toHaveStyle({
        minHeight: 104,
        borderRadius: 14,
        backgroundColor: lightColors.tile,
      });
    }
    expect(screen.getByText('Every swipe counts')).toHaveStyle({ color: lightColors.textTertiary, fontSize: 12 });
  });

  it('keeps the coin drawing away from screen readers', async () => {
    await open();
    expect(screen.queryByTestId('mystery-coin')).toBeNull();
    const coin = screen.getByTestId('mystery-coin', { includeHiddenElements: true });
    expect(coin.props.accessibilityElementsHidden).toBe(true);
    expect(coin.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  describe('in each theme (S-15)', () => {
    const HIDDEN = { includeHiddenElements: true };
    const ui = () => <MysteryCoinsSheet visible onClose={onClose} />;
    const question = () => screen.getByText('?', HIDDEN);
    const grabber = () => {
      const first = screen.getByTestId('mystery-coins-sheet').children[0];
      if (typeof first !== 'object') throw new Error('no grabber');
      return first;
    };
    const tileIcon = (name: 'heart-outline' | 'bookmark-outline') =>
      screen.getByText(glyph(Ionicons.glyphMap[name]), HIDDEN);

    it('draws the dark sheet: #1A1512, the grabber #4A3F37, the amber halo, the ink chip', async () => {
      const result = await renderInScheme(ui(), 'dark');
      expect(screen.getByTestId('mystery-coins-sheet')).toHaveStyle({ backgroundColor: '#1A1512' });
      expect(grabber()).toHaveStyle({ backgroundColor: '#4A3F37' });
      expect(screen.getByTestId('mystery-coins-halo')).toHaveStyle({ backgroundColor: 'rgba(250, 182, 42, 0.16)' });
      expect(screen.getByTestId('mystery-coins-chip')).toHaveStyle({ backgroundColor: '#17120E' });
      expect(screen.getByText('COMING SOON')).toHaveStyle({ color: '#FAB62A' });
      expect(screen.getByRole('header', { name: 'Mystery coins' })).toHaveStyle({ color: '#FFFCE3' });
      expect(screen.getByText(BODY)).toHaveStyle({ color: '#D9CFC2' });
      for (const id of ['mystery-coins-tile-heart', 'mystery-coins-tile-bookmark']) {
        expect(screen.getByTestId(id)).toHaveStyle({ backgroundColor: '#241D19' });
      }
      expect(screen.getByText('Swipe')).toHaveStyle({ color: '#FFFCE3' });
      expect(tileIcon('heart-outline')).toHaveStyle({ color: '#FFFCE3' });
      expect(tileIcon('bookmark-outline')).toHaveStyle({ color: '#FFFCE3' });
      expect(screen.getByText('Every swipe counts')).toHaveStyle({ color: '#B5AA9C' });
      expect(screen.getByRole('button', { name: 'Got it' })).toHaveStyle({ backgroundColor: '#FAB62A' });
      expect(screen.getByText('Got it')).toHaveStyle({ color: '#17120E' });
      expect(question()).toHaveStyle({ color: '#7A451E' });
      expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
      // The coin drawing stays as it is in both themes (S-15 dark); its '?' is #7A451E, which is also
      // the light value of tokens that change, so the sweep would count it.
      expect(await findUnchangedColours(ui(), { allow: { testIDs: ['mystery-coin'] } })).toEqual([]);
    });

    it('keeps light: the chip #E7EFF6 with #143A5E, the tiles #F5F5F7, the same coin', async () => {
      await renderInScheme(ui(), 'light');
      expect(screen.getByTestId('mystery-coins-chip')).toHaveStyle({ backgroundColor: '#E7EFF6' });
      expect(screen.getByText('COMING SOON')).toHaveStyle({ color: '#143A5E' });
      expect(screen.getByTestId('mystery-coins-tile-heart')).toHaveStyle({ backgroundColor: '#F5F5F7' });
      expect(question()).toHaveStyle({ color: '#7A451E' });
    });

    it('draws the coin the same in both themes', async () => {
      const coinColours = async (scheme: 'light' | 'dark') => {
        const result = await renderInScheme(ui(), scheme);
        const coin = screen.getByTestId('mystery-coin', HIDDEN);
        const colours = coin.children.map((child) =>
          typeof child === 'object' ? [child.props.style, child.children.length] : null,
        );
        const mark = question().props.style as unknown;
        await result.unmount();
        return JSON.stringify([colours, mark]);
      };
      expect(await coinColours('dark')).toBe(await coinColours('light'));
    });
  });
});
