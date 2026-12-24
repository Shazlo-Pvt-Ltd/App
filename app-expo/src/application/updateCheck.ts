import type { AppStateSource } from './backgroundFlush';
import { UNKNOWN_APP_VERSION } from '../lib/env';
import { isOlderVersion } from '../lib/version';

/** While the version is fine, coming back to the app asks Core again at most this often. */
const RECHECK_MS = 60 * 60 * 1000;

export interface UpdateCheck {
  subscribe(listener: () => void): () => void;
  /** True while Core says this version of the app is too old to run. */
  getSnapshot(): boolean;
  /** Asks Core. Never rejects. */
  check(): Promise<void>;
}

export interface UpdateCheckDeps {
  /** This app's version, as in `env().appVersion`. */
  installed: string;
  /** Core's `minAppVersion`. */
  readMinimum: () => Promise<string>;
  now: () => number;
  log: Record<'warn' | 'error', (message: string, data?: Record<string, unknown>) => void>;
}

/**
 * The forced-update check (architecture section 17, P5). Only a clear answer from Core changes
 * anything: with no signal, or a minimum that is not a version, people carry on as they were, so a
 * bad connection or a typing mistake on the server never locks anyone out.
 */
export function createUpdateCheck({ installed, readMinimum, now, log }: UpdateCheckDeps): UpdateCheck {
  const listeners = new Set<() => void>();
  let required = false;
  let fineAt: number | null = null;
  let running: Promise<void> | null = null;

  function isFresh(): boolean {
    if (fineAt === null) return false;
    const age = now() - fineAt;
    return age >= 0 && age < RECHECK_MS;
  }

  async function ask(): Promise<void> {
    let minimum: string;
    try {
      minimum = await readMinimum();
    } catch (error) {
      log.warn('Minimum app version could not be read', {
        message: error instanceof Error ? error.message : 'unknown',
      });
      return;
    }
    const older = isOlderVersion(installed, minimum);
    if (older === null) log.error('App version cannot be compared with the minimum', { installed, minimum });
    fineAt = older ? null : now();
    if (required === (older === true)) return;
    required = older === true;
    listeners.forEach((listener) => listener());
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => required,
    check() {
      // A build that does not know its version cannot be called old.
      if (installed === UNKNOWN_APP_VERSION || isFresh()) return Promise.resolve();
      running ??= ask().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

/** Checks each time the app comes back to the front. Returns a function that stops listening. */
export function checkForUpdateWhenForegrounded(appState: AppStateSource, update: Pick<UpdateCheck, 'check'>) {
  const subscription = appState.addEventListener('change', (next) => {
    if (next === 'active') void update.check();
  });
  return () => subscription.remove();
}
