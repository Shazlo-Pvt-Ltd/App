/**
 * Keeps the swipe queue of the identity signed in now open, and only that one (architecture
 * sections 7, 9 and 12): one database at a time, its flusher sending with that identity's client.
 *
 * - An identity is "on" while it is a guest, upgrading, a customer or leaving. Signing up keeps
 *   the uid, so the queue stays open through it.
 * - When the uid changes or goes, the flusher stops and the database closes. Swipes still unsent
 *   stay in that database and go out the next time that identity opens it, never as anyone else.
 * - If the identity changes while its database is still opening, the late database is closed.
 * - A database that could not be opened is tried again, less and less often, while that identity is on.
 */
import type { ApolloClient } from '@apollo/client';

import { capacityFor, type Capacity, type SwipeFlusher, type SwipeQueue, type SwipeRepository } from '../features/feed';
import type { Database } from '../infrastructure/storage/userDb';
import type { SessionSnapshot } from '../session/sessionLifecycle';
import type { SessionState } from '../session/domain/session';

export interface SwipeQueueHostDeps {
  lifecycle: {
    getSnapshot(): SessionSnapshot<ApolloClient>;
    subscribe(listener: () => void): () => void;
  };
  openDatabase(uid: string): Promise<Database>;
  createRepository(db: Database): SwipeRepository;
  /** `onDrained` must be called after each sending round, so capacity is checked again. */
  createFlusher(repository: SwipeRepository, client: ApolloClient, onDrained: () => void): SwipeFlusher;
  /**
   * Others that keep data in the identity's database (the checkout pointer) attach here, on the
   * same connection: called once it is open; what it returns is called just before it closes.
   */
  onDatabaseOpen?(db: Database, client: ApolloClient): () => void;
  log: { error(message: string, data?: Record<string, unknown>): void };
}

/** The wait before the second try to open a database; it doubles up to the longest wait. */
export const OPEN_RETRY_BASE_MS = 1_000;
const OPEN_RETRY_MAX_MS = 30_000;

export interface SwipeQueueHost extends SwipeQueue {
  /** Sends what is due now (app to background, before leaving). Resolves at once with no queue. */
  flush(): Promise<void>;
}

interface Open {
  uid: string;
  db: Database;
  repository: SwipeRepository;
  flusher: SwipeFlusher;
  detach: () => void;
}

function activeUid(state: SessionState): string | null {
  switch (state.status) {
    case 'guest':
    case 'upgrading':
    case 'customer':
    case 'leaving':
      return state.uid;
    default:
      return null;
  }
}

export function createSwipeQueueHost(deps: SwipeQueueHostDeps): SwipeQueueHost {
  const listeners = new Set<() => void>();
  const roundListeners = new Set<() => void>();
  let open: Open | null = null;
  /** The uid being opened or open; a database that finishes opening for another uid is closed. */
  let wanted: string | null = null;
  let capacity: Capacity = 'ok';
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  function notify(): void {
    listeners.forEach((listener) => listener());
  }

  function recheckCapacity(): void {
    if (!open) return;
    const next = capacityFor(open.repository.openCount(), capacity);
    if (next === capacity) return;
    capacity = next;
    notify();
  }

  /** After each sending round: capacity may have changed, and the Liked tab re-reads its counts. */
  function afterRound(): void {
    recheckCapacity();
    roundListeners.forEach((listener) => listener());
  }

  function close(): void {
    if (!open) return;
    open.flusher.stop();
    open.detach();
    open.db.closeSync();
    open = null;
    capacity = 'ok';
    notify();
  }

  async function openFor(uid: string, client: ApolloClient): Promise<void> {
    let db: Database;
    try {
      db = await deps.openDatabase(uid);
    } catch (error) {
      deps.log.error('Swipe queue could not open', { message: error instanceof Error ? error.message : 'unknown' });
      // A passing failure (a full disk, say) must not leave this person without a queue until a restart.
      if (wanted !== uid) return;
      const wait = Math.min(OPEN_RETRY_MAX_MS, OPEN_RETRY_BASE_MS * 2 ** failures);
      failures += 1;
      retryTimer = setTimeout(() => void openFor(uid, client), wait);
      return;
    }
    if (wanted !== uid) {
      db.closeSync();
      return;
    }
    const repository = deps.createRepository(db);
    const detach = deps.onDatabaseOpen?.(db, client) ?? (() => undefined);
    open = { uid, db, repository, flusher: deps.createFlusher(repository, client, afterRound), detach };
    capacity = capacityFor(repository.openCount(), 'ok');
    notify();
    void open.flusher.start();
  }

  function sync(): void {
    const { state, client } = deps.lifecycle.getSnapshot();
    const uid = activeUid(state);
    if (uid === wanted) return;
    wanted = uid;
    clearTimeout(retryTimer);
    failures = 0;
    close();
    if (uid !== null) void openFor(uid, client);
  }

  deps.lifecycle.subscribe(sync);
  sync();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    isReady: () => open !== null,

    record(event) {
      if (!open) return 'unavailable';
      const result = open.repository.insert(event);
      if (result === 'queued') open.flusher.swiped();
      recheckCapacity();
      return result;
    },

    swipedProductIds: (answeredSince) => (open ? open.repository.swipedProductIds(answeredSince) : new Set<string>()),

    capacity: () => capacity,

    likeProgress: (since) => (open ? open.repository.likeProgress(since) : { saving: 0, notKept: 0 }),

    subscribeRounds(listener) {
      roundListeners.add(listener);
      return () => roundListeners.delete(listener);
    },

    flush: () => (open ? open.flusher.flush() : Promise.resolve()),
  };
}
