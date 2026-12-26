import type { AppStateStatus } from 'react-native';

import { checkForUpdateWhenForegrounded, createUpdateCheck } from '../updateCheck';

const HOUR = 60 * 60 * 1000;

function setUp({ installed = '4.0.0', minimum = '4.0.0' as string | Error } = {}) {
  const core = { minimum };
  let time = 1_000_000;
  const readMinimum = jest.fn(async () => {
    if (core.minimum instanceof Error) throw core.minimum;
    return core.minimum;
  });
  const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const check = createUpdateCheck({ installed, readMinimum, now: () => time, log });
  return { core, readMinimum, log, check, wait: (ms: number) => (time += ms) };
}

describe('the minimum version check', () => {
  it('asks for nothing and blocks nothing until it runs', () => {
    const { check, readMinimum } = setUp({ minimum: '9.0.0' });
    expect(check.getSnapshot()).toBe(false);
    expect(readMinimum).not.toHaveBeenCalled();
  });

  it('an older app must update, and listeners are told once', async () => {
    const { check } = setUp({ minimum: '4.0.1' });
    const listener = jest.fn();
    check.subscribe(listener);
    await check.check();
    expect(check.getSnapshot()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    await check.check();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it.each(['4.0.0', '3.0.0', '1'])('an app at or above the minimum (%s) carries on', async (minimum) => {
    const { check } = setUp({ minimum });
    await check.check();
    expect(check.getSnapshot()).toBe(false);
  });

  it('a listener that left hears nothing', async () => {
    const { check } = setUp({ minimum: '5.0.0' });
    const listener = jest.fn();
    check.subscribe(listener)();
    await check.check();
    expect(listener).not.toHaveBeenCalled();
  });

  it('lets people in when Core cannot be reached, and asks again next time', async () => {
    const { check, core, readMinimum, log } = setUp({ minimum: new Error('Network request failed') });
    await expect(check.check()).resolves.toBeUndefined();
    expect(check.getSnapshot()).toBe(false);
    expect(log.warn).toHaveBeenCalledTimes(1);
    core.minimum = '5.0.0';
    await check.check();
    expect(readMinimum).toHaveBeenCalledTimes(2);
    expect(check.getSnapshot()).toBe(true);
  });

  it('a lost connection does not lift the block', async () => {
    const { check, core } = setUp({ minimum: '5.0.0' });
    await check.check();
    core.minimum = new Error('Network request failed');
    await check.check();
    expect(check.getSnapshot()).toBe(true);
  });

  it('lifts the block when Core lowers the minimum again', async () => {
    const { check, core } = setUp({ minimum: '5.0.0' });
    await check.check();
    core.minimum = '4.0.0';
    await check.check(); // asked again at once: a blocked person is waiting
    expect(check.getSnapshot()).toBe(false);
  });

  it.each(['', 'latest', '4.0.0-beta'])(
    'a minimum that is not a version (%p) blocks nobody and is reported',
    async (minimum) => {
      const { check, log } = setUp({ minimum });
      await check.check();
      expect(check.getSnapshot()).toBe(false);
      expect(log.error).toHaveBeenCalledWith('App version cannot be compared with the minimum', {
        installed: '4.0.0',
        minimum,
      });
    },
  );

  it('a build that does not know its own version (0.0.0) is not blocked', async () => {
    const { check, readMinimum } = setUp({ installed: '0.0.0', minimum: '5.0.0' });
    await check.check();
    expect(readMinimum).not.toHaveBeenCalled();
    expect(check.getSnapshot()).toBe(false);
  });

  it('asks at most once an hour while the version is fine', async () => {
    const { check, core, readMinimum, wait } = setUp();
    await check.check();
    core.minimum = '5.0.0';
    wait(HOUR - 1);
    await check.check();
    expect(readMinimum).toHaveBeenCalledTimes(1);
    wait(1);
    await check.check();
    expect(readMinimum).toHaveBeenCalledTimes(2);
    expect(check.getSnapshot()).toBe(true);
  });

  it("asks again when the phone's clock was set back", async () => {
    const { check, readMinimum, wait } = setUp();
    await check.check();
    wait(-24 * HOUR);
    await check.check();
    expect(readMinimum).toHaveBeenCalledTimes(2);
  });

  it('two checks at the same moment ask once', async () => {
    const { check, readMinimum } = setUp({ minimum: '5.0.0' });
    await Promise.all([check.check(), check.check()]);
    expect(readMinimum).toHaveBeenCalledTimes(1);
    expect(check.getSnapshot()).toBe(true);
  });
});

describe('checking when the app comes back to the front', () => {
  it('checks when it becomes active, not when it leaves, until told to stop', () => {
    const listeners = new Set<(state: AppStateStatus) => void>();
    const appState = {
      addEventListener: (_type: 'change', listener: (state: AppStateStatus) => void) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
    };
    const emit = (state: AppStateStatus) => listeners.forEach((listener) => listener(state));
    const check = jest.fn(async () => undefined);
    const stop = checkForUpdateWhenForegrounded(appState, { check });
    emit('background');
    emit('inactive');
    expect(check).not.toHaveBeenCalled();
    emit('active');
    expect(check).toHaveBeenCalledTimes(1);
    stop();
    emit('active');
    expect(check).toHaveBeenCalledTimes(1);
  });
});
