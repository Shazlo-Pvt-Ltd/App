import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { Checkbox, CheckboxMark } from '../Checkbox';
import { Chip } from '../Chip';
import { Divider } from '../Divider';
import { Icon, isIconName } from '../Icon';
import { Pill, type PillTone } from '../Pill';
import { Radio, RadioRow } from '../Radio';
import { Screen } from '../Screen';

/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);
/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };

describe('Checkbox', () => {
  it('reports its state and calls back with the next one', async () => {
    const onChange = jest.fn();
    await render(<Checkbox checked={false} onChange={onChange} accessibilityLabel="Make this my default" />);
    const box = screen.getByRole('checkbox', { name: 'Make this my default' });
    expect(box).not.toBeChecked();
    await fireEvent.press(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('draws the kit box: white with a 1.5 grey border, navy with a 15 white tick when on', async () => {
    await render(
      <View>
        <Checkbox checked={false} onChange={jest.fn()} accessibilityLabel="Off" />
        <Checkbox checked onChange={jest.fn()} accessibilityLabel="On" />
      </View>,
    );
    const off = screen.getByRole('checkbox', { name: 'Off' });
    const on = screen.getByRole('checkbox', { name: 'On' });
    expect(off).toHaveStyle({ width: 48, height: 48 });
    expect(off.children[0]).toHaveStyle({
      width: 22,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: lightColors.borderControl,
      backgroundColor: lightColors.card,
    });
    expect(on).toBeChecked();
    expect(on.children[0]).toHaveStyle({ backgroundColor: lightColors.brand });
    expect(screen.getByText(glyph(Ionicons.glyphMap.checkmark), HIDDEN)).toHaveStyle({
      fontSize: 15,
      color: lightColors.textOnBrand,
    });
  });
});

describe('CheckboxMark', () => {
  it('draws the off box: 22, 4 corners, white with a 1.5 grey border and no tick', async () => {
    await render(
      <View testID="row">
        <CheckboxMark checked={false} />
      </View>,
    );
    const box = screen.getByTestId('row').children[0];
    if (box === undefined || typeof box === 'string') throw new Error('no box');
    expect(box).toHaveStyle({
      width: 22,
      height: 22,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: lightColors.borderControl,
      backgroundColor: lightColors.card,
    });
    expect(screen.queryByText(glyph(Ionicons.glyphMap.checkmark), HIDDEN)).toBeNull();
  });

  it('draws the on box navy with a 15 white tick', async () => {
    await render(
      <View testID="row">
        <CheckboxMark checked />
      </View>,
    );
    expect(screen.getByTestId('row').children[0]).toHaveStyle({
      width: 22,
      backgroundColor: lightColors.brand,
      borderColor: lightColors.brand,
    });
    expect(screen.getByText(glyph(Ionicons.glyphMap.checkmark), HIDDEN)).toHaveStyle({
      fontSize: 15,
      color: lightColors.textOnBrand,
    });
  });

  it('is only a drawing: no touch target and nothing for a screen reader', async () => {
    await render(
      <View testID="row">
        <CheckboxMark checked />
      </View>,
    );
    const box = screen.getByTestId('row').children[0];
    if (box === undefined || typeof box === 'string') throw new Error('no box');
    expect(box.props.importantForAccessibility).toBe('no');
    expect(box.props.onPress).toBeUndefined();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('lets a whole row be the checkbox, as S-37 does', async () => {
    const onPress = jest.fn();
    await render(
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel="Denim Boyfriend Shorts"
        accessibilityState={{ checked: true }}
        onPress={onPress}
      >
        <CheckboxMark checked />
        <Text>Denim Boyfriend Shorts</Text>
      </Pressable>,
    );
    const row = screen.getByRole('checkbox', { name: 'Denim Boyfriend Shorts' });
    expect(row).toBeChecked();
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Radio', () => {
  it('reports its state and calls back', async () => {
    const onPress = jest.fn();
    await render(
      <View>
        <Radio checked accessibilityLabel="Cash on delivery" onPress={jest.fn()} />
        <Radio checked={false} accessibilityLabel="UPI on delivery" onPress={onPress} />
      </View>,
    );
    expect(screen.getByRole('radio', { name: 'Cash on delivery' })).toBeChecked();
    const upi = screen.getByRole('radio', { name: 'UPI on delivery' });
    expect(upi).not.toBeChecked();
    expect(upi).toHaveStyle({ width: 48, height: 48 });
    await fireEvent.press(upi);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws a 17 ring: 2px ink with a 9 dot when on, 1.5px grey when off', async () => {
    await render(
      <View>
        <Radio checked accessibilityLabel="On" onPress={jest.fn()} />
        <Radio checked={false} accessibilityLabel="Off" onPress={jest.fn()} />
      </View>,
    );
    const ring = (name: string) => {
      const box = screen.getByRole('radio', { name }).children[0];
      if (box === undefined || typeof box === 'string') throw new Error('no box');
      expect(box).toHaveStyle({ width: 20, height: 20 });
      const inner = box.children[0];
      if (inner === undefined || typeof inner === 'string') throw new Error('no ring');
      return inner;
    };
    const on = ring('On');
    expect(on).toHaveStyle({ width: 17, borderWidth: 2, borderColor: lightColors.textPrimary });
    expect(on.children[0]).toHaveStyle({ width: 9, height: 9, backgroundColor: lightColors.textPrimary });
    const off = ring('Off');
    expect(off).toHaveStyle({ width: 17, borderWidth: 1.5, borderColor: lightColors.borderControl });
    expect(off.children).toHaveLength(0);
  });

  it('takes a label, which names it and makes the whole row pressable', async () => {
    const onPress = jest.fn();
    await render(<Radio checked={false} label="It does not fit" onPress={onPress} />);
    const row = screen.getByRole('radio', { name: 'It does not fit' });
    expect(row).toHaveStyle({ minHeight: 48 });
    expect(screen.getByText('It does not fit')).toHaveStyle({ fontSize: 15 });
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('lays choices out in 52-high rows', async () => {
    const onPress = jest.fn();
    await render(<RadioRow checked label="UPI on delivery" onPress={onPress} />);
    const row = screen.getByRole('radio', { name: 'UPI on delivery' });
    expect(row).toBeChecked();
    expect(row).toHaveStyle({ minHeight: 52, flexDirection: 'row', gap: 10 });
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Chip', () => {
  it('reports the selected kind as selected and draws a navy tick before a 15/600 navy label', async () => {
    await render(<Chip label="Kurtas" kind="selected" onPress={jest.fn()} />);
    const chip = screen.getByRole('button', { name: 'Kurtas' });
    expect(chip).toBeSelected();
    expect(chip).toHaveStyle({
      minHeight: 40,
      borderRadius: 20,
      backgroundColor: lightColors.brandSoft,
      borderWidth: 1.5,
      borderColor: lightColors.brand,
      gap: 6,
    });
    expect(screen.getByText(glyph(Ionicons.glyphMap.checkmark), HIDDEN)).toHaveStyle({
      fontSize: 14,
      color: lightColors.textBrand,
    });
    expect(screen.getByText('Kurtas')).toHaveStyle({ fontSize: 15, color: lightColors.textBrand });
  });

  it('draws the default kind white with a grey border, no tick, and calls back', async () => {
    const onPress = jest.fn();
    await render(<Chip label="Dresses" onPress={onPress} />);
    const chip = screen.getByRole('button', { name: 'Dresses' });
    expect(chip).not.toBeSelected();
    expect(chip).toHaveStyle({
      backgroundColor: lightColors.card,
      borderWidth: 1,
      borderColor: lightColors.chipBorder,
    });
    expect(screen.queryByText(glyph(Ionicons.glyphMap.checkmark), HIDDEN)).toBeNull();
    await fireEvent.press(chip);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws the solid kind navy with a white label', async () => {
    await render(<Chip label="Swiping" kind="solid" onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Swiping' })).toHaveStyle({ backgroundColor: lightColors.brand });
    expect(screen.getByText('Swiping')).toHaveStyle({ color: lightColors.textOnBrand });
  });

  it('acts as a radio when asked, checked when not the default kind', async () => {
    await render(
      <View>
        <Chip label="Home" kind="selected" role="radio" onPress={jest.fn()} />
        <Chip label="Work" role="radio" onPress={jest.fn()} />
      </View>,
    );
    expect(screen.getByRole('radio', { name: 'Home' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Work' })).not.toBeChecked();
  });

  it('takes a gap of its own', async () => {
    await render(<Chip label="Kurtas" kind="selected" gap={4} onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Kurtas' })).toHaveStyle({ gap: 4 });
  });

  it('is a plain label without onPress', async () => {
    await render(<Chip label="Coming soon" />);
    expect(screen.getByText('Coming soon')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Pill', () => {
  it.each([
    ['neutral', lightColors.surface, lightColors.textPrimary],
    ['shipped', lightColors.shippedSoft, lightColors.shippedText],
    ['brand', lightColors.brandSoft, lightColors.textBrand],
    ['viewer', lightColors.viewerSoft, lightColors.viewerText],
    ['return', lightColors.returnSoft, lightColors.returnText],
    ['danger', lightColors.soldOutSoft, lightColors.soldOutText],
  ] as [PillTone, string, string][])('draws the %s tone as its fill and label colours', async (tone, fill, label) => {
    await render(<Pill label="Shipped" tone={tone} testID="pill" />);
    expect(screen.getByTestId('pill')).toHaveStyle({ backgroundColor: fill, minHeight: 22, borderRadius: 11 });
    expect(screen.getByText('Shipped')).toHaveStyle({ color: label, fontSize: 13 });
  });

  it('draws a kit or Ionicons icon 13 in the label colour', async () => {
    await render(
      <View>
        <Pill label="Shipped" tone="shipped" icon="box" />
        <Pill label="Placed" icon="time-outline" />
      </View>,
    );
    expect(screen.getByText(glyph(Ionicons.glyphMap['cube-outline']), HIDDEN)).toHaveStyle({
      fontSize: 13,
      color: lightColors.shippedText,
    });
    expect(screen.getByText(glyph(Ionicons.glyphMap['time-outline']), HIDDEN)).toHaveStyle({
      fontSize: 13,
      color: lightColors.textPrimary,
    });
  });
});

describe('Divider', () => {
  it('shows its label between two lines in the line colour', async () => {
    await render(<Divider label="or with email" />);
    const label = screen.getByText('or with email');
    expect(label).toHaveStyle({ fontSize: 13, color: lightColors.textTertiary });
    const row = label.parent;
    expect(row).toHaveStyle({ flexDirection: 'row', gap: 4 });
    expect(row?.children[0]).toHaveStyle({ height: 1, backgroundColor: lightColors.border });
    expect(row?.children[2]).toHaveStyle({ height: 1, backgroundColor: lightColors.border });
  });

  it('takes the design text box width', async () => {
    await render(<Divider label="or" labelWidth={30} />);
    expect(screen.getByText('or')).toHaveStyle({ width: 30, textAlign: 'center' });
  });
});

describe('Icon', () => {
  it('draws the hand from MaterialCommunityIcons', async () => {
    await render(<Icon name="hand" size={28} testID="icon" />);
    const icon = screen.getByTestId('icon', HIDDEN);
    expect(icon).toHaveTextContent(glyph(MaterialCommunityIcons.glyphMap['hand-pointing-up']));
    expect(icon).toHaveStyle({
      fontFamily: MaterialCommunityIcons.getFontFamily(),
      fontSize: 28,
      color: lightColors.textPrimary,
    });
  });

  it('draws chat as the square bubble with lines', async () => {
    await render(<Icon name="chat" testID="icon" color="textTertiary" />);
    const icon = screen.getByTestId('icon', HIDDEN);
    expect(icon).toHaveTextContent(glyph(MaterialCommunityIcons.glyphMap['message-text-outline']));
    expect(icon).toHaveStyle({ fontSize: 24, color: lightColors.textTertiary });
  });

  it('draws pencil, send and trash from Feather', async () => {
    await render(<Icon name="trash" testID="icon" />);
    const icon = screen.getByTestId('icon', HIDDEN);
    expect(icon).toHaveTextContent(glyph(Feather.glyphMap['trash-2']));
    expect(icon).toHaveStyle({ fontFamily: Feather.getFontFamily() });
  });

  it('draws returns as Feather rotate-ccw, the Return items glyph', async () => {
    await render(<Icon name="returns" size={18} testID="icon" />);
    const icon = screen.getByTestId('icon', HIDDEN);
    expect(icon).toHaveTextContent(glyph(Feather.glyphMap['rotate-ccw']));
    expect(icon).toHaveStyle({ fontFamily: Feather.getFontFamily(), fontSize: 18, color: lightColors.textPrimary });
  });

  it('draws the solid glyph when filled', async () => {
    await render(<Icon name="star" filled color="accent" testID="icon" />);
    expect(screen.getByTestId('icon', HIDDEN)).toHaveTextContent(glyph(Ionicons.glyphMap.star));
  });

  it('is hidden from screen readers', async () => {
    await render(<Icon name="heart" testID="icon" />);
    expect(screen.queryByTestId('icon')).toBeNull();
  });

  it('tells kit names from Ionicons names', () => {
    expect(isIconName('wifiOff')).toBe(true);
    expect(isIconName('paper-plane-outline')).toBe(false);
    expect(isIconName('toString')).toBe(false);
  });
});

/** Draws `ui` in dark and runs both sweeps: no light-only colour, and nothing left as in light. */
async function drawDark(ui: ReactElement) {
  const result = await renderInScheme(ui, 'dark');
  expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  return { sweep: () => findUnchangedColours(ui) };
}

/** The first child element of a node. */
function firstChild(node: { children: (unknown | string)[] } | null | undefined) {
  const child = node?.children[0];
  if (child === undefined || typeof child === 'string') throw new Error('no child');
  return child as ReturnType<typeof screen.getByRole>;
}

describe('Checkbox in dark', () => {
  it('draws off on the card colour with a #4A3F37 border, and on amber with an ink tick', async () => {
    const { sweep } = await drawDark(
      <View>
        <Checkbox checked={false} onChange={jest.fn()} accessibilityLabel="Off" />
        <Checkbox checked onChange={jest.fn()} accessibilityLabel="On" />
      </View>,
    );
    expect(firstChild(screen.getByRole('checkbox', { name: 'Off' }))).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(firstChild(screen.getByRole('checkbox', { name: 'On' }))).toHaveStyle({
      backgroundColor: '#FAB62A',
      borderColor: '#FAB62A',
    });
    expect(screen.getByText(glyph(Ionicons.glyphMap.checkmark), HIDDEN)).toHaveStyle({ color: '#17120E' });
    expect(await sweep()).toEqual([]);
  });

  it('keeps one style object per scheme, however often it draws', async () => {
    const box = () => firstChild(screen.getByTestId('row'));
    const sheetOf = () => (box().props.style as unknown[])[0];
    const ui = (checked: boolean) => (
      <View testID="row">
        <CheckboxMark checked={checked} />
      </View>
    );
    await renderInScheme(ui(false), 'dark');
    const first = sheetOf();
    await screen.rerender(ui(true));
    await screen.rerender(ui(false));
    expect(sheetOf()).toBe(first);

    await renderInScheme(ui(false), 'light');
    expect(sheetOf()).not.toBe(first);
    expect(sheetOf()).toEqual(expect.objectContaining({ backgroundColor: lightColors.card }));
  });
});

describe('Radio in dark', () => {
  it('draws the ring and dot paper when on, and a #4A3F37 ring when off', async () => {
    const { sweep } = await drawDark(
      <View>
        <Radio checked accessibilityLabel="On" onPress={jest.fn()} />
        <RadioRow checked={false} label="Off" onPress={jest.fn()} />
      </View>,
    );
    const on = firstChild(firstChild(screen.getByRole('radio', { name: 'On' })));
    expect(on).toHaveStyle({ borderColor: '#FFFCE3' });
    expect(firstChild(on)).toHaveStyle({ backgroundColor: '#FFFCE3' });
    expect(firstChild(firstChild(screen.getByRole('radio', { name: 'Off' })))).toHaveStyle({
      borderColor: '#4A3F37',
    });
    expect(screen.getByText('Off')).toHaveStyle({ color: '#FFFCE3' });
    expect(await sweep()).toEqual([]);
  });
});

describe('Chip in dark', () => {
  it('draws the default chip on the card colour with a #4A3F37 border and a paper label', async () => {
    const { sweep } = await drawDark(<Chip label="Dresses" onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Dresses' })).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(screen.getByText('Dresses')).toHaveStyle({ color: '#FFFCE3' });
    expect(await sweep()).toEqual([]);
  });

  it('draws the selected chip #241D19 with an amber border, and a paper label and tick', async () => {
    const { sweep } = await drawDark(<Chip label="Kurtas" kind="selected" onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Kurtas' })).toHaveStyle({
      backgroundColor: '#241D19',
      borderColor: '#FAB62A',
    });
    expect(screen.getByText('Kurtas')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(glyph(Ionicons.glyphMap.checkmark), HIDDEN)).toHaveStyle({ color: '#FFFCE3' });
    expect(await sweep()).toEqual([]);
  });

  it('draws the solid chip amber with an ink label', async () => {
    const { sweep } = await drawDark(<Chip label="Swiping" kind="solid" onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Swiping' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('Swiping')).toHaveStyle({ color: '#17120E' });
    expect(await sweep()).toEqual([]);
  });
});

describe('Pill in each theme', () => {
  it.each([
    ['neutral', '#241D19', '#FFFCE3'],
    ['shipped', '#241D19', '#9CC3E6'],
    ['brand', '#241D19', '#FFFCE3'],
    ['danger', '#241D19', '#FF9A94'],
    ['return', '#241D19', '#FFB08A'],
    ['viewer', '#241D19', '#FAB62A'],
  ] as [PillTone, string, string][])('draws the %s tone in dark on %s with a %s label', async (tone, fill, label) => {
    const ui = <Pill label="Shipped" tone={tone} icon="box" testID="pill" />;
    const { sweep } = await drawDark(ui);
    expect(screen.getByTestId('pill')).toHaveStyle({ backgroundColor: fill, borderWidth: 0 });
    expect(screen.getByText('Shipped')).toHaveStyle({ color: label });
    expect(screen.getByText(glyph(Ionicons.glyphMap['cube-outline']), HIDDEN)).toHaveStyle({ color: label });
    expect(await sweep()).toEqual([]);
  });

  it.each([
    ['danger', '#FDECEB'],
    ['return', '#F6EDE6'],
    ['viewer', '#FFF4CC'],
  ] as [PillTone, string][])('keeps the %s fill %s in light', async (tone, fill) => {
    await renderInScheme(<Pill label="Shipped" tone={tone} testID="pill" />, 'light');
    expect(screen.getByTestId('pill')).toHaveStyle({ backgroundColor: fill });
  });

  it.each(['light', 'dark'] as const)('has no border in %s, with the label 9 in from each side', async (scheme) => {
    await renderInScheme(<Pill label="Shipped" testID="pill" />, scheme);
    expect(screen.getByTestId('pill')).toHaveStyle({ borderWidth: 0, paddingHorizontal: 9 });
  });
});

describe('Divider and Screen in dark', () => {
  it('draws the lines #2E2622 and the label in the tertiary grey', async () => {
    const { sweep } = await drawDark(<Divider label="or with email" />);
    const label = screen.getByText('or with email');
    expect(label).toHaveStyle({ color: '#B5AA9C' });
    expect(label.parent?.children[0]).toHaveStyle({ backgroundColor: '#2E2622' });
    expect(await sweep()).toEqual([]);
  });

  it('draws the plain line #2E2622', async () => {
    const result = await renderInScheme(<Divider />, 'dark');
    expect(styleOf(result.toJSON() as HostNode).backgroundColor).toBe('#2E2622');
  });

  it('draws the screen root ink (#0E0B09)', async () => {
    const ui = (
      <Screen>
        <Text>Content</Text>
      </Screen>
    );
    const result = await drawDark(ui);
    expect(screen.getByText('Content')).toBeTruthy();
    const root = (await renderInScheme(ui, 'dark')).toJSON() as HostNode;
    expect(styleOf(root).backgroundColor).toBe('#0E0B09');
    expect(await result.sweep()).toEqual([]);
  });
});
