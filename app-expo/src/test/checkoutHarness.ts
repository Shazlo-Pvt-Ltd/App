/**
 * A real checkout engine against the pretend Core (`b21Simulator`), through the real Apollo
 * client, with the pointer in memory and timers fired by the test (`tick`). For screen tests.
 */
import { createCheckoutCore } from '../features/checkout/api/checkout';
import { createCheckoutEngine } from '../features/checkout/checkoutEngine';
import type { AttemptStore } from '../features/checkout/data/attemptStore';
import type { Pointer } from '../features/checkout/domain/checkoutRules';
import { createApolloClient } from '../infrastructure/graphql/client';
import { createB21Simulator, type SimLine } from './b21Simulator';

function memoryStore(): AttemptStore {
  let pointer: Pointer | null = null;
  return {
    read: () => pointer,
    write: (next) => {
      pointer = next;
    },
    clear: () => {
      pointer = null;
    },
  };
}

export function createCheckoutHarness(cart?: SimLine[]) {
  const sim = createB21Simulator(cart);
  const client = createApolloClient({
    uri: 'http://core.test/graphql',
    expectedUid: 'uid-A',
    appVersion: '4.0.0',
    auth: {
      currentUid: () => 'uid-A',
      getIdToken: async () => 'token',
      refreshIdToken: async () => undefined,
      getAppCheckToken: async () => 'app-check',
    },
    session: { ensureSession: async () => undefined, onSignedOut: () => undefined },
    newRequestId: () => 'req',
    persistedQueries: false,
    fetch: sim.fetch,
    random: () => 0,
  });
  const store = memoryStore();
  const timers = new Map<number, () => void>();
  let handles = 0;
  let keys = 0;
  const engine = createCheckoutEngine({
    store,
    core: createCheckoutCore(client),
    newKey: () => `key-${++keys}`,
    now: () => 1_000,
    setTimer: (run) => {
      handles += 1;
      timers.set(handles, run);
      return handles;
    },
    clearTimer: (handle) => timers.delete(handle as number),
    random: () => 0,
    onCommitted: () => undefined,
    onClosed: () => undefined,
    log: { info: () => undefined },
  });
  const hub = { engine: () => engine, subscribe: () => () => undefined };
  /** Fires the engine's pending backoff timers, as time passing would. */
  const tick = () => {
    const due = [...timers.values()];
    timers.clear();
    due.forEach((run) => run());
  };
  return { sim, engine, store, hub, tick };
}
