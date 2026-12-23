import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fireEvent, render, screen } from '@testing-library/react-native';

import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type DiffAllow,
  type HostTree,
} from '../../../test/theme';
import { typography } from '../../tokens';
import { Button, type ButtonProps } from '../Button';

const draw = (props: Partial<ButtonProps> = {}) => render(<Button label="Save" onPress={jest.fn()} {...props} />);

const button = () => screen.getByRole('button');

/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);
/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };

describe('Button sizes', () => {
  it('is 54 high with 12 corners and a 16/600 label by default', async () => {
    await draw();
    expect(button()).toHaveStyle({ minHeight: 54, borderRadius: 12, paddingHorizontal: 30 });
    expect(screen.getByText('Save')).toHaveStyle({ fontSize: 16, fontFamily: typography.button.fontFamily });
  });

  it.each([
    ['medium', 52, 12, 16],
    ['small', 50, 12, 16],
    ['compact', 48, 12, 15],
    ['xsmall', 46, 12, 16],
    ['large', 54, 14, 16],
  ] as const)('size %s is %i high with %i corners and a %i label', async (size, height, radius, fontSize) => {
    await draw({ size });
    expect(button()).toHaveStyle({ minHeight: height, borderRadius: radius });
    expect(screen.getByText('Save')).toHaveStyle({ fontSize });
  });

  it('keeps a 48 touch target on the 46 button', async () => {
    await draw({ size: 'xsmall' });
    expect(button().props.hitSlop).toEqual({ top: 1, bottom: 1 });
  });

  it('draws the welcome buttons 54 high with 14 corners and a 17 label, whatever the size', async () => {
    await draw({ variant: 'gold', size: 'compact' });
    expect(button()).toHaveStyle({ minHeight: 54, borderRadius: 14, backgroundColor: lightColors.goldSolid });
    expect(screen.getByText('Save')).toHaveStyle({ fontSize: 17, color: lightColors.inkFixed });
  });
});

describe('Button variants', () => {
  it('fills the danger button rust with a white label', async () => {
    await draw({ variant: 'danger' });
    expect(button()).toHaveStyle({ backgroundColor: '#A63A0A' });
    expect(screen.getByText('Save')).toHaveStyle({ color: lightColors.textOnBrand });
  });

  it('fills the secondary button with the card colour and a grey border', async () => {
    await draw({ variant: 'secondary' });
    expect(button()).toHaveStyle({
      backgroundColor: lightColors.card,
      borderWidth: 1,
      borderColor: lightColors.borderButton,
    });
  });

  it('reports the blocked button as disabled, ignores presses and does not dim it', async () => {
    const onPress = jest.fn();
    await draw({ variant: 'blocked', onPress, label: 'Pick a size for 1 item' });
    expect(button()).toBeDisabled();
    expect(button()).toHaveStyle({ backgroundColor: lightColors.blockedFill });
    expect(button()).not.toHaveStyle({ opacity: 0.6 });
    expect(screen.getByText('Pick a size for 1 item')).toHaveStyle({ fontSize: 15, color: lightColors.textSecondary });
    await fireEvent.press(button());
    expect(onPress).not.toHaveBeenCalled();
  });

  it('dims a disabled button and ignores presses', async () => {
    const onPress = jest.fn();
    await draw({ disabled: true, onPress });
    expect(button()).toBeDisabled();
    expect(button()).toHaveStyle({ opacity: 0.6 });
    await fireEvent.press(button());
    expect(onPress).not.toHaveBeenCalled();
  });

  it('calls back when pressed', async () => {
    const onPress = jest.fn();
    await draw({ onPress });
    await fireEvent.press(button());
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Button while busy', () => {
  it('shows a spinner instead of the label and blocks presses', async () => {
    const onPress = jest.fn();
    await draw({ busy: true, onPress });
    expect(button()).toBeBusy();
    expect(button()).toBeDisabled();
    expect(screen.queryByText('Save')).toBeNull();
    expect(screen.container.queryAll((node) => node.type === 'ActivityIndicator')).toHaveLength(1);
    await fireEvent.press(button());
    expect(onPress).not.toHaveBeenCalled();
  });

  it('keeps its name for a screen reader', async () => {
    await draw({ busy: true });
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });
});

describe('Button options', () => {
  it('draws a kit icon through its family: send is Feather', async () => {
    await draw({ icon: 'send', label: 'Share invite link' });
    const icon = screen.getByText(glyph(Feather.glyphMap.send), HIDDEN);
    expect(icon).toHaveStyle({ fontFamily: Feather.getFontFamily(), fontSize: 18, color: lightColors.textOnBrand });
  });

  it('still takes an Ionicons name', async () => {
    await draw({ icon: 'paper-plane-outline' });
    const icon = screen.getByText(glyph(Ionicons.glyphMap['paper-plane-outline']), HIDDEN);
    expect(icon).toHaveStyle({ fontFamily: Ionicons.getFontFamily(), fontSize: 18 });
  });

  it('hugs its label with 21 each side', async () => {
    await draw({ hug: true });
    expect(button()).toHaveStyle({ paddingHorizontal: 21, alignSelf: 'center' });
  });

  it('takes a label type that overrides the size', async () => {
    await draw({ size: 'small', labelVariant: 'buttonSmall' });
    expect(screen.getByText('Save')).toHaveStyle({ fontSize: 15 });
  });

  it('takes an accessibility label of its own', async () => {
    await draw({ accessibilityLabel: 'Save the address' });
    expect(screen.getByRole('button', { name: 'Save the address' })).toBeTruthy();
  });

  it('passes a style through for a fixed width', async () => {
    await draw({ style: { width: 174 } });
    expect(button()).toHaveStyle({ width: 174 });
  });
});

describe('Button in dark', () => {
  const ui = (props: Partial<ButtonProps> = {}) => <Button label="Save" onPress={jest.fn()} {...props} />;

  /** Draws the button in dark and runs both sweeps: no light-only colour, and nothing left as in light. */
  async function drawDark(props: Partial<ButtonProps> = {}, allow: DiffAllow = {}) {
    const result = await renderInScheme(ui(props), 'dark');
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    return { sweep: () => findUnchangedColours(ui(props), { allow }) };
  }

  it('fills the primary button amber with an ink label', async () => {
    const { sweep } = await drawDark();
    expect(button()).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#FAB62A' });
    expect(screen.getByText('Save')).toHaveStyle({ color: '#17120E' });
    expect(await sweep()).toEqual([]);
  });

  it('draws the secondary button on the card colour with a dark grey border and a paper label', async () => {
    const { sweep } = await drawDark({ variant: 'secondary' });
    expect(button()).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(screen.getByText('Save')).toHaveStyle({ color: '#FFFCE3' });
    expect(await sweep()).toEqual([]);
  });

  it('fills the danger button a lighter rust with an ink label', async () => {
    const { sweep } = await drawDark({ variant: 'danger' });
    expect(button()).toHaveStyle({ backgroundColor: '#E8875A', borderColor: '#E8875A' });
    expect(screen.getByText('Save')).toHaveStyle({ color: '#17120E' });
    expect(await sweep()).toEqual([]);
  });

  it('draws the blocked bar #241D19 with its own #B5AA9C label, and keeps #4A4A50 in light', async () => {
    const { sweep } = await drawDark({ variant: 'blocked', label: 'Pick a size for 1 item' });
    expect(button()).toHaveStyle({ backgroundColor: '#241D19' });
    expect(screen.getByText('Pick a size for 1 item')).toHaveStyle({ color: '#B5AA9C' });
    expect(await sweep()).toEqual([]);

    await renderInScheme(ui({ variant: 'blocked', label: 'Pick a size for 1 item' }), 'light');
    expect(screen.getByText('Pick a size for 1 item')).toHaveStyle({ color: '#4A4A50' });
  });

  // Welcome (S-01) is kept in dark: both of its buttons draw exactly as in light.
  it.each([
    ['gold', { backgroundColor: '#F6C752' }, '#111111'],
    ['outlineLight', { borderColor: 'rgba(255, 255, 255, 0.6)' }, '#FFFFFF'],
  ] as const)('draws the %s button the same in both themes', async (variant, box, label) => {
    // The gold label is the fixed ink (#111111) and the outline's is white on the photo (#FFFFFF): both
    // values are also light-theme text and backgrounds, so the sweep allows them here on purpose.
    const { sweep } = await drawDark({ variant }, { values: [label] });
    const dark = { box: styleOf(button()), label: styleOf(screen.getByText('Save')).color };
    expect(dark.box).toMatchObject(box);
    expect(dark.label).toBe(label);
    expect(await sweep()).toEqual([]);

    await renderInScheme(ui({ variant }), 'light');
    expect(styleOf(button())).toMatchObject(box);
    expect(styleOf(screen.getByText('Save')).color).toBe(label);
  });

  it('gives the busy spinner the label colour', async () => {
    await renderInScheme(ui({ busy: true }), 'dark');
    const [spinner] = screen.container.queryAll((node) => node.type === 'ActivityIndicator');
    expect(spinner?.props.color).toBe('#17120E');

    await renderInScheme(ui({ busy: true, variant: 'secondary' }), 'dark');
    const [secondary] = screen.container.queryAll((node) => node.type === 'ActivityIndicator');
    expect(secondary?.props.color).toBe('#FFFCE3');
  });

  it('draws its icon in the label colour', async () => {
    await renderInScheme(ui({ icon: 'send', label: 'Share invite link' }), 'dark');
    expect(screen.getByText(glyph(Feather.glyphMap.send), HIDDEN)).toHaveStyle({ color: '#17120E' });
  });
});
