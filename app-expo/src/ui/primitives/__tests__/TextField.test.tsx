import Ionicons from '@expo/vector-icons/Ionicons';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { TextInput } from 'react-native';

import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { TextField, type TextFieldProps } from '../TextField';

const draw = (props: Partial<TextFieldProps> = {}) =>
  render(<TextField label="Password" value="" onChangeText={jest.fn()} {...props} />);

const field = () => screen.getByLabelText('Password');
/** The view round the input that carries the field's touch target. */
const touchTarget = () => field().parent!;

/** Jest's TextInput is a class with mock native methods on its prototype, so this sees every focus. */
const focus = jest.spyOn((TextInput as unknown as { prototype: { focus: () => void } }).prototype, 'focus');
beforeEach(() => focus.mockClear());

describe('TextField', () => {
  it('draws the kit field: 46 high, 10 corners, a 1px grey border and 15 text 14 in from the edge', async () => {
    await draw();
    expect(field()).toHaveStyle({
      minHeight: 46,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: lightColors.borderControl,
      backgroundColor: lightColors.card,
      fontSize: 15,
      paddingHorizontal: 13,
    });
    expect(screen.getByText('Password')).toHaveStyle({ fontSize: 14, marginBottom: 5 });
  });

  // Android widens a touch target only for a view group, never for the input itself, so the slop
  // that makes the 46 field a 48 target has to sit on a view that focuses the input when pressed.
  it('keeps a 48 touch target on the 46 field: a press 1 above or below focuses the input', async () => {
    await draw();
    expect(touchTarget().props.hitSlop).toEqual({ top: 1, bottom: 1 });

    await fireEvent.press(touchTarget());
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('leaves the input, not the touch target, for a screen reader to focus, and the eye its own button', async () => {
    await draw({ secureTextEntry: true, revealLabel: 'Show password' });
    expect(touchTarget().props).toEqual(expect.objectContaining({ accessible: false, focusable: false }));
    expect(field().type).toBe('TextInput');
    expect(screen.getByRole('button', { name: 'Show password' }).parent).toBe(touchTarget());
  });

  it('does not focus a field that cannot be edited', async () => {
    await draw({ editable: false });
    await fireEvent.press(touchTarget());
    expect(focus).not.toHaveBeenCalled();
  });

  it('shows an error as an alert with a 1.5 rust border, and the text stays 14 in', async () => {
    await draw({ error: "That password doesn't match this email." });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("That password doesn't match this email.");
    expect(alert).toHaveStyle({ fontSize: 14, color: lightColors.danger });
    expect(field()).toHaveStyle({ borderWidth: 1.5, borderColor: lightColors.dangerStrong, paddingHorizontal: 12.5 });
  });

  it('shows the hint, but not while an error shows', async () => {
    await draw({ hint: 'At least 8 characters.' });
    expect(screen.getByText('At least 8 characters.')).toHaveStyle({ fontSize: 13, color: lightColors.textTertiary });

    await screen.rerender(
      <TextField
        label="Password"
        value=""
        onChangeText={jest.fn()}
        hint="At least 8 characters."
        error="Use at least 8 characters."
      />,
    );
    expect(screen.queryByText('At least 8 characters.')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Use at least 8 characters.');
  });

  it('shows and hides a password with the eye', async () => {
    await draw({ secureTextEntry: true, revealLabel: 'Show password' });
    expect(field().props.secureTextEntry).toBe(true);
    const eye = screen.getByRole('button', { name: 'Show password' });
    expect(eye).not.toBeSelected();

    await fireEvent.press(eye);
    expect(field().props.secureTextEntry).toBe(false);
    expect(eye).toBeSelected();

    await fireEvent.press(eye);
    expect(field().props.secureTextEntry).toBe(true);
    expect(focus).not.toHaveBeenCalled();
  });

  it('narrows the field to a width, such as Age', async () => {
    await render(<TextField label="Age" value="" onChangeText={jest.fn()} keyboardType="number-pad" width={120} />);
    expect(screen.getByLabelText('Age').parent).toHaveStyle({ width: 120 });
  });

  it('passes multiline through', async () => {
    await draw({ multiline: true, numberOfLines: 4 });
    expect(field().props.multiline).toBe(true);
    expect(field().props.numberOfLines).toBe(4);
    expect(field()).toHaveStyle({ textAlignVertical: 'top' });
  });

  it('reports typing', async () => {
    const onChangeText = jest.fn();
    await draw({ onChangeText });
    await fireEvent.changeText(field(), 'hunter22');
    expect(onChangeText).toHaveBeenCalledWith('hunter22');
  });
});

describe('TextField in dark', () => {
  const HIDDEN = { includeHiddenElements: true };
  const eyeGlyph = () => {
    const code = Ionicons.glyphMap['eye-outline'];
    return screen.getByText(typeof code === 'number' ? String.fromCodePoint(code) : code, HIDDEN);
  };
  const ui = (props: Partial<TextFieldProps> = {}) => (
    <TextField label="Password" value="" onChangeText={jest.fn()} placeholder="Your password" {...props} />
  );

  it('draws the field on the card colour with a dark grey border, paper text and a lighter placeholder', async () => {
    const result = await renderInScheme(ui({ secureTextEntry: true, revealLabel: 'Show password' }), 'dark');
    expect(field()).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37', color: '#FFFCE3' });
    expect(field().props.placeholderTextColor).toBe('#9A8E80');
    expect(screen.getByText('Password')).toHaveStyle({ color: '#FFFCE3' });
    expect(eyeGlyph()).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui({ secureTextEntry: true, revealLabel: 'Show password' }))).toEqual([]);
  });

  it('gives Android a paper cursor and amber selection handles in dark only', async () => {
    await renderInScheme(ui(), 'dark');
    expect(field().props.cursorColor).toBe('#FFFCE3');
    expect(field().props.selectionHandleColor).toBe('#FAB62A');

    // Light keeps the native cursor.
    await renderInScheme(ui(), 'light');
    expect(field().props.cursorColor).toBeUndefined();
    expect(field().props.selectionHandleColor).toBeUndefined();
  });

  it('draws an error with a lighter rust border and icon, and a #FFB08A message', async () => {
    const error = 'Use at least 8 characters.';
    const result = await renderInScheme(ui({ error }), 'dark');
    expect(field()).toHaveStyle({ borderWidth: 1.5, borderColor: '#E8875A' });
    expect(screen.getByRole('alert')).toHaveStyle({ color: '#FFB08A' });
    const warn = Ionicons.glyphMap['warning-outline'];
    expect(screen.getByText(typeof warn === 'number' ? String.fromCodePoint(warn) : warn, HIDDEN)).toHaveStyle({
      color: '#E8875A',
    });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui({ error }))).toEqual([]);
  });

  it('draws the hint in the dark tertiary grey', async () => {
    await renderInScheme(ui({ hint: 'At least 8 characters.' }), 'dark');
    expect(screen.getByText('At least 8 characters.')).toHaveStyle({ color: '#B5AA9C' });
  });
});
