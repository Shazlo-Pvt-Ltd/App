import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { MIN_TOUCH_TARGET_DP } from '../../../ui';
import { DeckSkeleton } from '../components/DeckSkeleton';
import { SeenAll } from '../components/SeenAll';

beforeAll(() => {
  initI18n();
});

const onStartAgain = jest.fn();
const onChangeFilters = jest.fn();

beforeEach(() => {
  onStartAgain.mockClear();
  onChangeFilters.mockClear();
});

const draw = (busy = false) =>
  render(<SeenAll onStartAgain={onStartAgain} busy={busy} onChangeFilters={onChangeFilters} />);

describe('SeenAll', () => {
  it('shows the title and the body that mentions filters', async () => {
    await draw();
    expect(screen.getByRole('header', { name: 'You have seen it all' })).toBeTruthy();
    expect(
      screen.getByText('New pieces come in every day. Go through everything again, or change your filters.'),
    ).toBeTruthy();
  });

  it('offers Change filters as a button with a touch area at least 44 high, which opens Filters', async () => {
    await draw();
    const link = screen.getByRole('button', { name: 'Change filters' });
    const style = StyleSheet.flatten(link.props.style) as { minHeight?: number };
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    expect(style.minHeight).toBe(MIN_TOUCH_TARGET_DP);
    await fireEvent.press(link);
    expect(onChangeFilters).toHaveBeenCalledTimes(1);
    expect(onStartAgain).not.toHaveBeenCalled();
  });

  it('draws Change filters as the design does: 15/500 ink, underlined, its text 27 under the button', async () => {
    await draw();
    expect(screen.getByText('Change filters')).toHaveStyle({
      fontSize: 15,
      lineHeight: 18,
      color: lightColors.textPrimary,
      textDecorationLine: 'underline',
      textAlign: 'center',
    });
    // The 18 line sits in the middle of the 48 area, so the area starts 15 nearer the button.
    expect(screen.getByTestId('change-filters')).toHaveStyle({ marginTop: 27 - (MIN_TOUCH_TARGET_DP - 18) / 2 });
  });

  it('starts swiping again from the button', async () => {
    await draw();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(onStartAgain).toHaveBeenCalledTimes(1);
    expect(onChangeFilters).not.toHaveBeenCalled();
  });

  it('shows Start swiping again as busy while the feed restarts', async () => {
    await draw(true);
    const button = screen.getByRole('button', { name: 'Start swiping again' });
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ busy: true }));
    await fireEvent.press(button);
    expect(onStartAgain).not.toHaveBeenCalled();
  });
});

describe('SeenAll and the waiting card in dark (S-18)', () => {
  const TITLE = 'You have seen it all';
  const BODY = 'New pieces come in every day. Go through everything again, or change your filters.';
  const ui = () => <SeenAll onStartAgain={onStartAgain} busy={false} onChangeFilters={onChangeFilters} />;

  it('draws the title paper, the body #D9CFC2, the button amber with an ink label, Change filters paper', async () => {
    const result = await renderInScheme(ui(), 'dark');
    expect(screen.getByRole('header', { name: TITLE })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(BODY)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByRole('button', { name: 'Start swiping again' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('Start swiping again')).toHaveStyle({ color: '#17120E' });
    expect(screen.getByText('Change filters')).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui())).toEqual([]);
  });

  it('draws the waiting card #1A1512 with #241D19 blocks', async () => {
    const result = await renderInScheme(<DeckSkeleton />, 'dark');
    const card = screen.getByTestId('deck-skeleton');
    expect(card).toHaveStyle({ backgroundColor: '#1A1512' });
    const photo = card.children[0];
    if (typeof photo !== 'object') throw new Error('no photo block');
    expect(photo).toHaveStyle({ backgroundColor: '#241D19' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(<DeckSkeleton />)).toEqual([]);
  });

  it('keeps the light waiting card #F4F4F6 with #E6E6EA blocks', async () => {
    await renderInScheme(<DeckSkeleton />, 'light');
    const card = screen.getByTestId('deck-skeleton');
    expect(card).toHaveStyle({ backgroundColor: '#F4F4F6' });
    const photo = card.children[0];
    if (typeof photo !== 'object') throw new Error('no photo block');
    expect(photo).toHaveStyle({ backgroundColor: '#E6E6EA' });
  });
});
