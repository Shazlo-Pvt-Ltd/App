import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet, Text, useWindowDimensions } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { Dialog } from '../Dialog';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const onDismiss = jest.fn();
const PHONE = { width: 390, height: 844, scale: 3, fontScale: 1 };

beforeEach(() => {
  onDismiss.mockClear();
  jest.mocked(useWindowDimensions).mockReturnValue(PHONE);
});

const open = (props: { dismissable?: boolean } = {}) =>
  render(
    <Dialog
      onDismiss={onDismiss}
      dismissable={props.dismissable}
      accessibilityLabel="Delete your account?"
      testID="dialog"
    >
      <Text>This cannot be undone.</Text>
    </Dialog>,
  );

const scrim = () => screen.getByTestId('dialog-scrim', { includeHiddenElements: true });
const card = () => screen.getByTestId('dialog');
const scroll = () => screen.getByTestId('dialog-scroll');

describe('Dialog', () => {
  it('shows its children in the card', async () => {
    await open();
    expect(screen.getByText('This cannot be undone.')).toBeTruthy();
  });

  it('is dismissed by a tap on the scrim', async () => {
    await open();
    await fireEvent.press(scrim());
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('ignores the scrim while it may not be dismissed', async () => {
    await open({ dismissable: false });
    await fireEvent.press(scrim());
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByText('This cannot be undone.')).toBeTruthy();
  });

  it('is a modal for screen readers, with its name, and hides the scrim from them', async () => {
    await open();
    const named = screen.getByLabelText('Delete your account?');
    expect(named).toBe(card());
    expect(named.props.accessibilityViewIsModal).toBe(true);
    expect(screen.queryByTestId('dialog-scrim')).toBeNull();
    expect(scrim().props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('covers the screen with a 45% black scrim', async () => {
    await open();
    expect(scrim()).toHaveStyle({
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: lightColors.scrim,
    });
  });

  it('draws the card white with 16 corners, its content padded 26 at the top and 20 at the sides and bottom', async () => {
    await open();
    expect(card()).toHaveStyle({ backgroundColor: lightColors.card, borderRadius: 16 });
    // The padding is the scrolling content's, so it scrolls away with the content.
    expect(StyleSheet.flatten(scroll().props.contentContainerStyle)).toMatchObject({
      paddingTop: 26,
      paddingHorizontal: 20,
      paddingBottom: 20,
    });
  });

  it('shrinks the card to the room it has and scrolls the content, letting a tap through while the keyboard is up', async () => {
    await open();
    // A card taller than the room above the keyboard shrinks instead of spilling past both ends.
    expect(card()).toHaveStyle({ flexShrink: 1 });
    const content = scroll();
    expect(content.parent).toBe(card());
    // As tall as its content until the card runs out of room.
    expect(content).toHaveStyle({ flexGrow: 0 });
    expect(within(content).getByText('This cannot be undone.')).toBeTruthy();
    // A tap on Delete with the keyboard open presses it, rather than only closing the keyboard.
    expect(content.props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('is 342 wide on a 390 screen, and 24 from each side on a narrower one', async () => {
    await open();
    expect(card()).toHaveStyle({ width: 342 });
    await screen.unmount();
    jest.mocked(useWindowDimensions).mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 1 });
    await open();
    expect(card()).toHaveStyle({ width: 272 });
  });

  it('rises with the keyboard and keeps to the safe area', async () => {
    await render(
      <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
        <Dialog onDismiss={onDismiss} accessibilityLabel="Delete your account?" testID="dialog">
          <Text>Password</Text>
        </Dialog>
      </SafeAreaInsetsContext.Provider>,
    );
    // The card sits in the view that avoids the keyboard, inside the safe area.
    const avoiding = card().parent;
    expect(avoiding).toHaveStyle({ flex: 1, justifyContent: 'center', alignItems: 'center' });
    expect(avoiding?.parent).toHaveStyle({ paddingTop: 24, paddingBottom: 34 });
  });
});

describe('Dialog in dark', () => {
  const ui = (
    <Dialog onDismiss={onDismiss} accessibilityLabel="Delete your account?" testID="dialog">
      <Text>This cannot be undone.</Text>
    </Dialog>
  );

  it('darkens the scrim to 60% black and draws the card #1A1512', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(scrim()).toHaveStyle({ backgroundColor: 'rgba(0, 0, 0, 0.6)' });
    expect(card()).toHaveStyle({ backgroundColor: '#1A1512', borderRadius: 16 });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
