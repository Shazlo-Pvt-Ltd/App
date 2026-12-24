import type { AppStateStatus } from 'react-native';

import { restartWhenForegrounded } from '../sessionRecovery';

function fakeAppState() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  return {
    addEventListener: (_type: 'change', listener: (state: AppStateStatus) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    emit: (state: AppStateStatus) => listeners.forEach((listener) => listener(state)),
  };
}

describe('starting a failed session again when the app comes back to the front', () => {
  it('asks once each time the app becomes active, and not when it leaves', () => {
    const appState = fakeAppState();
    const lifecycle = { retryStart: jest.fn(() => Promise.resolve()) };
    restartWhenForegrounded(appState, lifecycle);

    appState.emit('inactive');
    appState.emit('background');
    expect(lifecycle.retryStart).not.toHaveBeenCalled();
    appState.emit('active');
    expect(lifecycle.retryStart).toHaveBeenCalledTimes(1);
  });

  it('stops listening when asked', () => {
    const appState = fakeAppState();
    const lifecycle = { retryStart: jest.fn(() => Promise.resolve()) };
    restartWhenForegrounded(appState, lifecycle)();
    appState.emit('active');
    expect(lifecycle.retryStart).not.toHaveBeenCalled();
  });
});
