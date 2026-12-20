import { isOnline, onReconnect, type NetworkState } from '../connectivity';

function fakeNetwork() {
  const listeners = new Set<(state: NetworkState) => void>();
  return {
    subscribe: (listener: (state: NetworkState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (isConnected: boolean | null, isInternetReachable: boolean | null) =>
      listeners.forEach((listener) => listener({ isConnected, isInternetReachable })),
  };
}

describe('isOnline', () => {
  it('is online when connected and not known to lack internet', () => {
    expect(isOnline({ isConnected: true, isInternetReachable: true })).toBe(true);
    expect(isOnline({ isConnected: true, isInternetReachable: null })).toBe(true);
  });

  it('is offline when not connected, or connected without internet', () => {
    expect(isOnline({ isConnected: false, isInternetReachable: null })).toBe(false);
    expect(isOnline({ isConnected: true, isInternetReachable: false })).toBe(false);
  });

  it('does not know before the phone has said', () => {
    expect(isOnline({ isConnected: null, isInternetReachable: null })).toBeNull();
  });
});

describe('onReconnect', () => {
  it('fires once each time the network comes back, and not for the first report', () => {
    const network = fakeNetwork();
    const listener = jest.fn();
    onReconnect(network, listener);

    network.emit(true, true);
    expect(listener).not.toHaveBeenCalled();
    network.emit(false, null);
    network.emit(false, null);
    network.emit(true, null);
    expect(listener).toHaveBeenCalledTimes(1);
    network.emit(true, true);
    expect(listener).toHaveBeenCalledTimes(1);
    network.emit(true, false);
    network.emit(true, true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('fires when a phone that started offline gets a connection', () => {
    const network = fakeNetwork();
    const listener = jest.fn();
    onReconnect(network, listener);
    network.emit(false, null);
    network.emit(true, null);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('ignores reports that do not say either way', () => {
    const network = fakeNetwork();
    const listener = jest.fn();
    onReconnect(network, listener);
    network.emit(false, null);
    network.emit(null, null);
    expect(listener).not.toHaveBeenCalled();
    network.emit(true, null);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops listening when asked', () => {
    const network = fakeNetwork();
    const listener = jest.fn();
    const stop = onReconnect(network, listener);
    network.emit(false, null);
    stop();
    network.emit(true, null);
    expect(listener).not.toHaveBeenCalled();
  });
});
