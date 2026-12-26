import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { DiscoverHeader, type DiscoverHeaderProps } from '../components/DiscoverHeader';

beforeAll(() => {
  initI18n();
});

const handlers = () => ({ onCollection: jest.fn(), onProfile: jest.fn() });

const draw = (props: Partial<DiscoverHeaderProps> = {}) =>
  render(<DiscoverHeader collection="WOMEN" coinsEnabled={false} coinCount={0} {...handlers()} {...props} />);

describe('DiscoverHeader', () => {
  it('shows the WOMEN and MEN tabs, marks the chosen one and reports a change', async () => {
    const h = handlers();
    await draw(h);
    const women = screen.getByRole('tab', { name: 'WOMEN' });
    const men = screen.getByRole('tab', { name: 'MEN' });
    expect(women.props.accessibilityState.selected).toBe(true);
    expect(men.props.accessibilityState.selected).toBe(false);
    await fireEvent.press(men);
    expect(h.onCollection).toHaveBeenCalledWith('MEN');
    await fireEvent.press(women);
    expect(h.onCollection).toHaveBeenLastCalledWith('WOMEN');
  });

  it('underlines the chosen collection in amber and dims the other, as on S-11', async () => {
    await draw({ collection: 'MEN' });
    expect(screen.getByRole('tab', { name: 'MEN' }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByText('MEN')).toHaveStyle({
      borderBottomColor: lightColors.accent,
      color: lightColors.textOnWash,
    });
    expect(screen.getByText('WOMEN')).toHaveStyle({ borderBottomColor: 'transparent', opacity: 0.62 });
  });

  it('gives a customer the profile icon, which opens Profile', async () => {
    const h = handlers();
    await draw(h);
    await fireEvent.press(screen.getByRole('button', { name: 'Profile' }));
    expect(h.onProfile).toHaveBeenCalledTimes(1);
  });

  it('gives a guest the same bar: the profile icon and no JOIN NOW', async () => {
    // The header no longer knows who is signed in; guests and customers see one bar (S-09, S-10).
    await draw({ coinsEnabled: true });
    expect(screen.getByRole('button', { name: 'Profile' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'JOIN NOW' })).toBeNull();
    expect(screen.queryByText('JOIN NOW')).toBeNull();
  });

  it("shows the coins pill, 'Mystery coins, 0', only while the build has the flag", async () => {
    const view = await draw({ coinsEnabled: true });
    expect(screen.getByLabelText('Mystery coins, 0')).toBeTruthy();
    await view.rerender(<DiscoverHeader collection="WOMEN" coinsEnabled={false} coinCount={0} {...handlers()} />);
    expect(screen.queryByLabelText(/coins/i)).toBeNull();
    expect(screen.queryByTestId('coins-pill')).toBeNull();
  });

  it('selects neither tab for All, dimmed and with no underline, and offers both', async () => {
    const h = handlers();
    await draw({ ...h, collection: 'ALL' });
    for (const name of ['WOMEN', 'MEN']) {
      expect(screen.getByRole('tab', { name }).props.accessibilityState.selected).toBe(false);
      expect(screen.getByText(name)).toHaveStyle({ borderBottomColor: 'transparent', opacity: 0.62 });
    }
    await fireEvent.press(screen.getByRole('tab', { name: 'WOMEN' }));
    expect(h.onCollection).toHaveBeenCalledWith('WOMEN');
  });

  it('makes the coins pill a button that calls onCoins', async () => {
    const onCoins = jest.fn();
    await draw({ coinsEnabled: true, onCoins });
    await fireEvent.press(screen.getByRole('button', { name: 'Mystery coins, 0' }));
    expect(onCoins).toHaveBeenCalledTimes(1);
  });

  it('leaves the coins pill a plain label without onCoins', async () => {
    await draw({ coinsEnabled: true });
    expect(screen.getByLabelText('Mystery coins, 0')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mystery coins, 0' })).toBeNull();
  });

  it("puts a store's name in the logo's place, in capitals, as a header read as written", async () => {
    await draw({ title: 'Zara' });
    expect(screen.queryByLabelText('Shazlo')).toBeNull();
    const title = screen.getByRole('header', { name: 'Zara' });
    expect(title).toHaveTextContent('ZARA');
    expect(title).toHaveStyle({ fontSize: 28, lineHeight: 34, letterSpacing: 1, color: lightColors.textOnWash });
    expect(title.props.numberOfLines).toBe(1);
    // It ends 8 before the WOMEN tab, which stays where it is with the logo (x128 on a 390 phone).
    expect(title).toHaveStyle({ width: 30 * (308 / 89) + 8.2 - 8, marginTop: 18 });
    expect(screen.getByRole('tab', { name: 'WOMEN' })).toBeTruthy();
  });

  it("puts a longer store's name on two smaller lines in the same slot", async () => {
    await draw({ title: 'Marks & Spencer' });
    const title = screen.getByRole('header', { name: 'Marks & Spencer' });
    expect(title).toHaveTextContent('MARKS & SPENCER');
    expect(title).toHaveStyle({ fontSize: 13, lineHeight: 16, marginTop: 18 });
    expect(title).toHaveStyle({ width: 30 * (308 / 89) + 8.2 - 8 });
    expect(title.props.numberOfLines).toBe(2);
  });

  // Android takes no touch outside a view's parent, whatever the view's slop: the bar's own box has
  // to reach as far as the touch areas in it do.
  it("reaches its box over the coins pill's whole touch area, still lays the row out from y54, and takes no touch itself", async () => {
    await draw({ coinsEnabled: true, onCoins: jest.fn() });
    const bar = screen.getByTestId('discover-header');
    const box = StyleSheet.flatten(bar.props.style) as { height: number; marginBottom: number };
    const slop = screen.getByRole('button', { name: 'Mystery coins, 0' }).props.hitSlop as { bottom: number };

    // The pill is 32 high at y19 (S-10).
    expect(box.height).toBeGreaterThanOrEqual(19 + 32 + slop.bottom);
    expect(box.height + box.marginBottom).toBe(54);
    expect(bar.props.pointerEvents).toBe('box-none');
  });

  it("reaches its box over the tabs' and the profile box's touch areas", async () => {
    await draw();
    const box = StyleSheet.flatten(screen.getByTestId('discover-header').props.style) as { height: number };
    const below = (name: string, role: 'tab' | 'button') =>
      (screen.getByRole(role, { name }).props.hitSlop as { bottom: number }).bottom;
    // The tabs are 36 high at y16, the profile box 40 at y14.
    expect(box.height).toBeGreaterThanOrEqual(16 + 36 + below('MEN', 'tab'));
    expect(box.height).toBeGreaterThanOrEqual(14 + 40 + below('Profile', 'button'));
  });

  it('shows the Shazlo logo 30 high, as in the design', async () => {
    await draw({ coinsEnabled: true });
    expect(screen.getByLabelText('Shazlo')).toHaveStyle({ height: 30 });
  });

  describe('on a phone narrower than the design', () => {
    const atWidth = (width: number) =>
      jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 780, scale: 3, fontScale: 1 });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('shrinks the logo to 26 high so the coins pill fits', async () => {
      atWidth(360);
      await draw({ coinsEnabled: true });
      expect(screen.getByLabelText('Shazlo')).toHaveStyle({ height: 26 });
      expect(screen.getByLabelText('Mystery coins, 0')).toBeTruthy();
    });

    it('keeps the full logo when the coins pill is off', async () => {
      atWidth(360);
      await draw({ coinsEnabled: false });
      expect(screen.getByLabelText('Shazlo')).toHaveStyle({ height: 30 });
    });

    it('keeps the full logo at the design width', async () => {
      atWidth(390);
      await draw({ coinsEnabled: true });
      expect(screen.getByLabelText('Shazlo')).toHaveStyle({ height: 30 });
    });
  });

  describe('in dark (S-10, S-11, S-39)', () => {
    const HIDDEN = { includeHiddenElements: true };
    const profileIcon = () => screen.getByTestId('icon-profile', HIDDEN);
    const ui = (props: Partial<DiscoverHeaderProps> = {}) => (
      <DiscoverHeader collection="WOMEN" coinsEnabled coinCount={0} {...handlers()} {...props} />
    );

    it('draws WOMEN and MEN in paper, the underline amber, the profile icon paper and the pill #241D19', async () => {
      const result = await renderInScheme(ui(), 'dark');
      expect(screen.getByText('WOMEN')).toHaveStyle({ color: '#FFFCE3', borderBottomColor: '#FAB62A' });
      expect(screen.getByText('MEN')).toHaveStyle({ color: '#FFFCE3', opacity: 0.62 });
      expect(profileIcon()).toHaveStyle({ tintColor: '#FFFCE3' });
      expect(screen.getByTestId('coins-pill')).toHaveStyle({ backgroundColor: '#241D19', borderColor: '#3A302A' });
      expect(screen.getByText('0')).toHaveStyle({ color: '#F6C752' });
      expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
      expect(await findUnchangedColours(ui())).toEqual([]);
    });

    it("draws a store's name in paper", async () => {
      const result = await renderInScheme(ui({ title: 'Marks & Spencer' }), 'dark');
      expect(screen.getByRole('header', { name: 'Marks & Spencer' })).toHaveStyle({ color: '#FFFCE3' });
      expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
      expect(await findUnchangedColours(ui({ title: 'Marks & Spencer' }))).toEqual([]);
    });

    it('keeps light as it was: white tabs, the profile icon #111111', async () => {
      await renderInScheme(ui(), 'light');
      expect(screen.getByText('WOMEN')).toHaveStyle({ color: '#FFFFFF', borderBottomColor: '#FAB62A' });
      expect(profileIcon()).toHaveStyle({ tintColor: '#111111' });
    });
  });
});
