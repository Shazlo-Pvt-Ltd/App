import type { AppStateSource } from './backgroundFlush';

/**
 * Starts the session again when the app comes back to the front, if it could not start before (no
 * signal, or the service was down). Once per return and never on a timer; `retryStart` does nothing
 * in any other state. Returns a function that stops listening.
 */
export function restartWhenForegrounded(
  appState: AppStateSource,
  lifecycle: { retryStart(): Promise<void> },
): () => void {
  const subscription = appState.addEventListener('change', (next) => {
    if (next === 'active') void lifecycle.retryStart();
  });
  return () => subscription.remove();
}
