import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, Linking, Text } from 'react-native';

import { initI18n } from '../../lib/i18n';
import { findLightOnlyColours, SchemeProvider, type HostTree } from '../../test/theme';
import type { ColorScheme } from '../../ui';
import { PLAY_PACKAGE, UpdateGate } from '../UpdateGate';

beforeAll(() => {
  initI18n();
});
afterEach(() => {
  jest.restoreAllMocks();
});

/** An update check whose answer the test sets. */
function fakeCheck(required = false) {
  const listeners = new Set<() => void>();
  let value = required;
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => value,
    set: (next: boolean) => {
      value = next;
      listeners.forEach((listener) => listener());
    },
  };
}

const show = (check: ReturnType<typeof fakeCheck>, scheme: ColorScheme = 'light') =>
  render(
    <SchemeProvider scheme={scheme}>
      <UpdateGate check={check}>
        <Text>The app</Text>
      </UpdateGate>
    </SchemeProvider>,
  );
const title = () => screen.queryByRole('header', { name: 'Update Shazlo' });
const button = () => screen.getByRole('button', { name: 'Update now' });

/** The Modal around the screen, which receives Android's Back as `requestClose`. */
function modal() {
  let node: ReturnType<typeof screen.getByTestId> | null = screen.getByTestId('update-gate');
  while (node && node.type !== 'Modal') node = node.parent;
  if (!node) throw new Error('No Modal around the update screen');
  return node;
}

describe('the update screen', () => {
  it('is not there while the version is fine', async () => {
    await show(fakeCheck());
    expect(title()).toBeNull();
    expect(screen.getByText('The app')).toBeTruthy();
  });

  it('covers the app when an update is needed, and goes when it no longer is', async () => {
    const check = fakeCheck();
    await show(check);
    await act(async () => check.set(true));
    expect(title()).toBeTruthy();
    expect(modal().props.transparent).not.toBe(true);
    await act(async () => check.set(false));
    expect(title()).toBeNull();
    expect(screen.getByText('The app')).toBeTruthy();
  });

  it('Update now opens this app in the Play Store', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show(fakeCheck(true));
    await fireEvent.press(button());
    expect(open.mock.calls).toEqual([[`market://details?id=${PLAY_PACKAGE}`]]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('uses the website on a phone without the Play Store app', async () => {
    const open = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValueOnce(new Error('No activity'))
      .mockResolvedValue(undefined);
    await show(fakeCheck(true));
    await fireEvent.press(button());
    expect(open).toHaveBeenLastCalledWith(`https://play.google.com/store/apps/details?id=${PLAY_PACKAGE}`);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what to do when nothing can open it, and lets the person try again', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No activity'));
    await show(fakeCheck(true));
    await fireEvent.press(button());
    expect(screen.getByRole('alert')).toHaveTextContent(/search for Shazlo/);
    open.mockResolvedValue(undefined);
    await fireEvent.press(button());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("Android's Back leaves the app instead of closing the screen", async () => {
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
    await show(fakeCheck(true));
    await act(async () => modal().props.onRequestClose());
    expect(exit).toHaveBeenCalledTimes(1);
    expect(title()).toBeTruthy();
  });

  it('is drawn in the dark theme too', async () => {
    await show(fakeCheck(true), 'dark');
    expect(findLightOnlyColours(screen.toJSON() as unknown as HostTree)).toEqual([]);
  });
});
