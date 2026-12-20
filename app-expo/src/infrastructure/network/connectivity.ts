import NetInfo from '@react-native-community/netinfo';

/** What the phone says about its connection; null while it does not know. */
export interface NetworkState {
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
}

export interface NetworkSource {
  /** Reports the state now, then each change; returns what stops it. */
  subscribe(listener: (state: NetworkState) => void): () => void;
}

/**
 * Online as far as the phone can tell: connected, and not known to be without internet (a
 * Wi-Fi with no internet behind it counts as offline). Null before the phone has said.
 */
export function isOnline(state: NetworkState): boolean | null {
  if (state.isConnected === null) return null;
  return state.isConnected && state.isInternetReachable !== false;
}

/**
 * Calls `listener` each time the network comes back: offline before, online now (architecture
 * sections 11 and 12, "network regained"). The first report only sets the starting point.
 * Returns what stops listening.
 */
export function onReconnect(source: NetworkSource, listener: () => void): () => void {
  let wasOnline: boolean | null = null;
  return source.subscribe((state) => {
    const online = isOnline(state);
    if (online === null) return;
    if (online && wasOnline === false) listener();
    wasOnline = online;
  });
}

/** The phone's own network status. */
const deviceNetwork: NetworkSource = { subscribe: (listener) => NetInfo.addEventListener(listener) };

/** `onReconnect` on the phone's network. */
export function whenReconnected(listener: () => void): () => void {
  return onReconnect(deviceNetwork, listener);
}
