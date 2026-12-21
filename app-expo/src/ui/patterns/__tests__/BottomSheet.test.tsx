import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import {
  findLightOnlyColours,
  findUnchangedColours,
  renderInScheme,
  styleOf,
  type HostTree,
} from '../../../test/theme';
import { BottomSheet } from '../BottomSheet';

const onClose = jest.fn();

beforeEach(() => {
  onClose.mockClear();
});

const open = (props: { dismissable?: boolean; visible?: boolean } = {}) =>
  render(
    <BottomSheet visible={props.visible ?? true} onClose={onClose} dismissable={props.dismissable} testID="sheet">
      <Text>Pick sizes</Text>
    </BottomSheet>,
  );

type Element = ReturnType<typeof screen.getByTestId>;

const scrim = () => screen.getByTestId('sheet-scrim', { includeHiddenElements: true });

/** The Modal that holds the sheet, which receives Android's Back as `requestClose`. */
function modal(): Element {
  let node: Element | null = screen.getByTestId('sheet');
  while (node && node.type !== 'Modal') node = node.parent;
  if (!node) throw new Error('No Modal around the sheet');
  return node;
}

describe('BottomSheet', () => {
  it('shows its content below the grabber while visible, and nothing while hidden', async () => {
    await open();
    expect(screen.getByText('Pick sizes')).toBeTruthy();
    await screen.unmount();
    await open({ visible: false });
    expect(screen.queryByText('Pick sizes')).toBeNull();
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

  it('ignores the scrim and Back while it may not be dismissed', async () => {
    await open({ dismissable: false });
    await fireEvent.press(scrim());
    await fireEvent(modal(), 'requestClose');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Pick sizes')).toBeTruthy();
  });

  it('is a modal for screen readers, with its name, and hides the scrim from them', async () => {
    await render(
      <BottomSheet visible onClose={onClose} accessibilityLabel="Share this item" testID="sheet">
        <Text>Share</Text>
      </BottomSheet>,
    );
    const sheet = screen.getByLabelText('Share this item');
    expect(sheet.props.accessibilityViewIsModal).toBe(true);
    expect(sheet.props.testID).toBe('sheet');
    expect(screen.queryByTestId('sheet-scrim')).toBeNull();
    expect(scrim().props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('is padded at the bottom by the safe area, or not at all when there is none', async () => {
    await open();
    expect(StyleSheet.flatten(screen.getByTestId('sheet').props.style).paddingBottom).toBe(0);
    await screen.unmount();
    await render(
      <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
        <BottomSheet visible onClose={onClose} testID="sheet">
          <Text>Pick sizes</Text>
        </BottomSheet>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(StyleSheet.flatten(screen.getByTestId('sheet').props.style).paddingBottom).toBe(34);
  });
});

describe('BottomSheet in dark', () => {
  const ui = (
    <BottomSheet visible onClose={onClose} testID="sheet">
      <Text>Pick sizes</Text>
    </BottomSheet>
  );

  it('darkens the scrim to 60% black and draws the sheet #1A1512 with a #4A3F37 grabber', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(styleOf(scrim()).backgroundColor).toBe('rgba(0, 0, 0, 0.6)');
    const sheet = screen.getByTestId('sheet');
    expect(sheet).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(sheet.children[0]).toHaveStyle({ width: 40, height: 5, backgroundColor: '#4A3F37' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
