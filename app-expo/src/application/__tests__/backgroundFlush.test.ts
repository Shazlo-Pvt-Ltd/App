import type { AppStateStatus } from 'react-native';

import { flushWhenBackgrounded, flushWhenReconnected } from '../backgroundFlush';

function fakeAppState() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  return {
    addEventListener: (_type: 'change', listener: (state: AppStateStatus) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    goTo: (state: AppStateStatus) => listeners.forEach((listener) => listener(state)),
  };
}

describe('sending swipes when the app goes to the background', () => {
  it('sends what waits as soon as the app is in the background, and logs it', () => {
    const appState = fakeAppState();
    const queue = { flush: jest.fn(() => Promise.resolve()) };
    const log = { info: jest.fn() };
    flushWhenBackgrounded(appState, queue, log);

    appState.goTo('inactive');
    appState.goTo('active');
    expect(queue.flush).not.toHaveBeenCalled();

    appState.goTo('background');
    expect(queue.flush).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith('swipe.flush_on_background');
  });

  it('stops listening when asked', () => {
    const appState = fakeAppState();
    const queue = { flush: jest.fn(() => Promise.resolve()) };
    const stop = flushWhenBackgrounded(appState, queue, { info: jest.fn() });
    stop();
    appState.goTo('background');
    expect(queue.flush).not.toHaveBeenCalled();
  });
});

describe('sending swipes when the network comes back', () => {
  it('sends what waits as soon as the network is back, and logs it', () => {
    let reconnected: () => void = () => undefined;
    const queue = { flush: jest.fn(() => Promise.resolve()) };
    const log = { info: jest.fn() };
    flushWhenReconnected(
      (listener) => {
        reconnected = listener;
        return () => undefined;
      },
      queue,
      log,
    );
    expect(queue.flush).not.toHaveBeenCalled();
    reconnected();
    expect(queue.flush).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith('swipe.flush_on_reconnect');
  });
});
