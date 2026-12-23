import { fireEvent, render, screen } from '@testing-library/react-native';

import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { fontFamily } from '../../tokens';
import { SegmentedControl } from '../SegmentedControl';

type Show = 'WOMEN' | 'MEN' | 'ALL';

const OPTIONS = [
  { value: 'WOMEN', label: 'Women' },
  { value: 'MEN', label: 'Men' },
  { value: 'ALL', label: 'All' },
] as const satisfies readonly { value: Show; label: string }[];

const onChange = jest.fn<void, [Show]>();

beforeEach(() => {
  onChange.mockClear();
});

/** The track: a radio group, not itself focusable, so a screen reader still reaches each segment. */
const track = () => screen.getByLabelText('Show');

const open = (value: Show = 'WOMEN') =>
  render(<SegmentedControl options={OPTIONS} value={value} onChange={onChange} accessibilityLabel="Show" />);

describe('SegmentedControl', () => {
  it('is a named group of three radios, only the selected one checked', async () => {
    await open('MEN');
    expect(track().props.accessibilityRole).toBe('radiogroup');
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: 'Men' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Women' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'All' })).not.toBeChecked();
  });

  it('draws the track 46 high in grey with 12 corners, padded 4, its segments 3 apart', async () => {
    await open();
    expect(track()).toHaveStyle({
      height: 46,
      padding: 4,
      gap: 3,
      borderRadius: 12,
      backgroundColor: lightColors.surface,
      flexDirection: 'row',
    });
  });

  it('draws the selected segment white with a soft shadow and a 15/600 ink label', async () => {
    await open();
    const selected = screen.getByRole('radio', { name: 'Women' });
    expect(selected).toHaveStyle({
      flex: 1,
      height: 38,
      borderRadius: 10,
      backgroundColor: lightColors.card,
      shadowColor: lightColors.shadowBlack,
      shadowOpacity: 0.08,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    });
    expect(screen.getByText('Women')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 15,
      color: lightColors.textPrimary,
    });
  });

  it('draws the other segments bare, with a 15/500 grey label', async () => {
    await open();
    const other = screen.getByRole('radio', { name: 'Men' });
    expect(other).toHaveStyle({ flex: 1, height: 38, borderRadius: 10 });
    expect(other).not.toHaveStyle({ backgroundColor: lightColors.card });
    expect(screen.getByText('Men')).toHaveStyle({
      fontFamily: fontFamily.medium,
      fontSize: 15,
      color: lightColors.textSecondary,
    });
  });

  it('gives each 38-high segment a 48 touch target', async () => {
    await open();
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.props.hitSlop).toEqual({ top: 5, bottom: 5 });
    }
    // The slop reaches 1 past the track; a track that clipped would cut the target back to 46 on Android.
    expect(track()).not.toHaveStyle({ overflow: 'hidden' });
  });

  it('calls back with the value of the segment pressed', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: 'All' }));
    expect(onChange).toHaveBeenCalledWith('ALL');
    await fireEvent.press(screen.getByRole('radio', { name: 'Men' }));
    expect(onChange).toHaveBeenLastCalledWith('MEN');
  });

  it('does nothing when the selected segment is pressed again', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: 'Women' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('SegmentedControl in dark', () => {
  const ui = <SegmentedControl options={OPTIONS} value="WOMEN" onChange={onChange} accessibilityLabel="Show" />;

  it('draws the track #241D19, the selected segment #1A1512 with a paper label, the others #D9CFC2', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(track()).toHaveStyle({ backgroundColor: '#241D19' });
    // The shadow keeps its colour: a shadow that turned light would glow.
    expect(screen.getByRole('radio', { name: 'Women' })).toHaveStyle({
      backgroundColor: '#1A1512',
      shadowColor: '#000000',
    });
    expect(screen.getByText('Women')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Men')).toHaveStyle({ color: '#D9CFC2' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
