import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { renderInScheme } from '../../../test/theme';
import { VersionLine } from '../components/VersionLine';

const VERSION = 'Shazlo 4.0.0';
const clip = () => screen.queryByTestId('version-clip');

async function tap(times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) await fireEvent.press(screen.getByText(VERSION));
}

async function wait(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeAll(() => {
  initI18n();
});

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('VersionLine', () => {
  it('plays the clip in place of the version on the third tap, for its 7 seconds', async () => {
    await render(<VersionLine />);
    await tap(2);
    expect(clip()).toBeNull();
    await tap(1);
    expect(clip()).toBeTruthy();
    expect(screen.queryByText(VERSION)).toBeNull();

    // The 7 seconds count from when the image shows, not from the tap.
    await wait(500);
    await fireEvent(screen.getByTestId('version-clip'), 'display');
    await wait(6_999);
    expect(clip()).toBeTruthy();
    await wait(1);
    expect(clip()).toBeNull();
    expect(screen.getByText(VERSION)).toBeTruthy();

    // The count starts over.
    await tap(2);
    expect(clip()).toBeNull();
  });

  it('does not add up slow taps', async () => {
    await render(<VersionLine />);
    await tap(2);
    await wait(601);
    await tap(1);
    expect(clip()).toBeNull();
  });

  it('shows the version again when the clip fails or never shows', async () => {
    await render(<VersionLine />);
    await tap(3);
    await fireEvent(screen.getByTestId('version-clip'), 'error', { nativeEvent: { error: 'no image' } });
    expect(screen.getByText(VERSION)).toBeTruthy();

    await tap(3);
    expect(clip()).toBeTruthy();
    await wait(9_000);
    expect(screen.getByText(VERSION)).toBeTruthy();
  });

  it('plays a different clip on the dark background', async () => {
    const source = async (scheme: 'light' | 'dark') => {
      const view = await renderInScheme(<VersionLine />, scheme);
      await tap(3);
      const shown = JSON.stringify(screen.getByTestId('version-clip').props.source);
      await view.unmount();
      return shown;
    };
    const light = await source('light');
    expect(light).toContain('crown-sword');
    expect(await source('dark')).not.toBe(light);
  });
});
