import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { CoinsPill } from '../components/CoinsPill';

beforeAll(() => {
  initI18n();
});

describe('CoinsPill', () => {
  it("reads 'Mystery coins, 0' and shows the count in coin gold", async () => {
    await render(<CoinsPill count={0} />);
    expect(screen.getByLabelText('Mystery coins, 0')).toBeTruthy();
    expect(screen.getByText('0')).toHaveStyle({ color: lightColors.coinText, fontSize: 15, lineHeight: 18 });
  });

  it('grows with the digits and says the count it shows', async () => {
    await render(<CoinsPill count={1250} />);
    expect(screen.getByLabelText('Mystery coins, 1250')).toBeTruthy();
    expect(screen.getByText('1250')).toBeTruthy();
    expect(screen.getByTestId('coins-pill')).toHaveStyle({ minWidth: 63, minHeight: 32, borderRadius: 16 });
  });

  it('is navy with the banner border, as on S-10', async () => {
    await render(<CoinsPill count={0} />);
    expect(screen.getByTestId('coins-pill')).toHaveStyle({
      backgroundColor: lightColors.banner,
      borderColor: lightColors.bannerBorder,
      borderWidth: 1,
    });
  });

  it('is not a button without onPress: it only says the count', async () => {
    await render(<CoinsPill count={0} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('coins-pill').props.onPress).toBeUndefined();
    expect(screen.getByTestId('coins-pill').props.accessibilityRole).toBeUndefined();
    expect(screen.getByTestId('coins-pill').props.accessibilityHint).toBeUndefined();
  });

  it("with onPress is a button named 'Mystery coins, 0' that opens the sheet", async () => {
    const onPress = jest.fn();
    await render(<CoinsPill count={0} onPress={onPress} />);
    const pill = screen.getByRole('button', { name: 'Mystery coins, 0' });
    expect(pill.props.accessibilityHint).toBe('Opens Mystery coins');
    await fireEvent.press(pill);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('as a button keeps the pill look and a 48 touch target', async () => {
    await render(<CoinsPill count={0} onPress={jest.fn()} />);
    const pill = screen.getByTestId('coins-pill');
    expect(pill).toHaveStyle({
      minWidth: 63,
      minHeight: 32,
      borderRadius: 16,
      backgroundColor: lightColors.banner,
      borderColor: lightColors.bannerBorder,
      borderWidth: 1,
    });
    const { top, bottom } = pill.props.hitSlop as { top: number; bottom: number };
    expect(32 + top + bottom).toBe(48);
    expect(screen.getByText('0')).toHaveStyle({ color: lightColors.coinText });
  });

  describe('in dark (S-10)', () => {
    it('is #241D19 with a 1dp #3A302A border and a #F6C752 count', async () => {
      const result = await renderInScheme(<CoinsPill count={0} onPress={jest.fn()} />, 'dark');
      expect(screen.getByTestId('coins-pill')).toHaveStyle({
        backgroundColor: '#241D19',
        borderColor: '#3A302A',
        borderWidth: 1,
      });
      expect(screen.getByText('0')).toHaveStyle({ color: '#F6C752' });
      expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
      // The count's coin gold is the same in both themes, as the design keeps it.
      expect(await findUnchangedColours(<CoinsPill count={0} onPress={jest.fn()} />)).toEqual([]);
    });

    it('keeps the light pill navy with no visible border', async () => {
      await renderInScheme(<CoinsPill count={0} />, 'light');
      expect(screen.getByTestId('coins-pill')).toHaveStyle({ backgroundColor: '#143A5E', borderColor: 'transparent' });
    });
  });
});
