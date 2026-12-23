import type { AppStateStatus } from 'react-native';

export interface AppStateSource {
  addEventListener(type: 'change', listener: (state: AppStateStatus) => void): { remove(): void };
}

/**
 * Sends the swipes still waiting as soon as the app goes to the background, before Android may
 * stop it (architecture section 12). Logs that it did, so a device run can tell this send apart
 * from the queue's own idle timer. Returns a function that stops listening.
 */
export function flushWhenBackgrounded(
  appState: AppStateSource,
  queue: { flush(): Promise<void> },
  log: { info(message: string, data?: Record<string, unknown>): void },
): () => void {
  const subscription = appState.addEventListener('change', (next) => {
    if (next !== 'background') return;
    log.info('swipe.flush_on_background');
    void queue.flush();
  });
  return () => subscription.remove();
}
