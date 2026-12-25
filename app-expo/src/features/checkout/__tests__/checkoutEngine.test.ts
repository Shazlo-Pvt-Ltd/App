/**
 * Checkout end to end against a pretend Core (`b21Simulator`): the real Apollo client and links,
 * the real pointer on real SQLite, and a network that loses, cuts off or reorders on command.
 * T1, T2 and T4–T7 are the P4 gate's cases (defined in architecture section 17).
 */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { createApolloClient } from '../../../infrastructure/graphql/client';
import { openUserDb, type Database } from '../../../infrastructure/storage/userDb';
import { createB21Simulator, line, type B21Simulator } from '../../../test/b21Simulator';
import { fakeUserDbPlatform } from '../../../test/fakeUserDbPlatform';
import { createCheckoutCore } from '../api/checkout';
import { createCheckoutEngine, type CheckoutEngine } from '../checkoutEngine';
import { createAttemptStore, type AttemptStore } from '../data/attemptStore';

const COD = { addressId: 'address-1', paymentMethod: 'COD' } as const;
const UPI = { addressId: 'address-1', paymentMethod: 'UPI_ON_DELIVERY' } as const;

let dir: string;
let db: Database;
let store: AttemptStore;
let sim: B21Simulator;
let timers: Map<number, () => void>;
let keys: number;
const onCommitted = jest.fn();
const onClosed = jest.fn();

function engineFor(simulator: B21Simulator): CheckoutEngine {
  let requests = 0;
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
    newRequestId: () => `req-${++requests}`,
    persistedQueries: false,
    fetch: simulator.fetch,
    random: () => 0,
  });
  let handles = 0;
  return createCheckoutEngine({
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
    onCommitted,
    onClosed,
    log: { info: () => undefined },
  });
}

/** Waits until the engine reaches `phase` (requests and retries run on real timers of 0 ms). */
async function until(engine: CheckoutEngine, phase: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (engine.getState().phase === phase) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`still ${engine.getState().phase}, never ${phase}`);
}

/** Waits until the engine has set a backoff timer again (its requests run on real timers). */
async function untilWaiting(): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (timers.size > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('never set a backoff timer');
}

/** Fires the engine's pending backoff timers, as time passing would. */
function tick(): void {
  const due = [...timers.values()];
  timers.clear();
  due.forEach((run) => run());
}

const count = (op: string) => sim.calls.filter((call) => call === op).length;

beforeEach(async () => {
  jest.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'checkout-engine-'));
  ({ db } = await openUserDb(fakeUserDbPlatform(dir).platform, 'uid-A', 'none', jest.fn()));
  store = createAttemptStore(db);
  sim = createB21Simulator();
  timers = new Map();
  keys = 0;
});

afterEach(() => {
  db.closeSync();
  rmSync(dir, { recursive: true, force: true });
});

describe('T1: an order placed normally', () => {
  it("reviews Core's quote, places one order, and writes each phase before its request", async () => {
    const engine = engineFor(sim);
    const written: (string | undefined)[] = [];
    sim.beforeHandling('CheckoutStart', () => written.push(store.read()?.phase));
    await engine.start(COD);
    expect(engine.getState()).toMatchObject({ phase: 'open', attempt: { status: 'OPEN', totalPaise: 99_900 } });
    expect(store.read()).toMatchObject({ phase: 'open', attemptId: engine.getState().attempt?.id });

    sim.beforeHandling('CheckoutConfirm', () => written.push(store.read()?.phase));
    await engine.confirm();
    expect(written).toEqual(['starting', 'confirming']);
    expect(engine.getState().phase).toBe('committed');
    expect(engine.getState().attempt?.orders).toHaveLength(1);
    expect(sim.orders).toHaveLength(1);
    expect(sim.cart).toEqual([]);
    expect(onCommitted).toHaveBeenCalledTimes(1);

    engine.acknowledge();
    expect(engine.getState().phase).toBe('idle');
    expect(store.read()).toBeNull();
  });
});

describe('T2: the answer to Place order is lost', () => {
  it('asks Core, then shows that one order without placing a second', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    sim.loseAnswers('CheckoutConfirm');
    await engine.confirm();
    expect(engine.getState().phase).toBe('reconciling');
    expect(store.read()?.phase).toBe('confirming');
    // Core placed it on the first request; the link's resends found it placed.
    expect(sim.orders).toHaveLength(1);

    sim.answerAgain('CheckoutConfirm');
    tick();
    await until(engine, 'committed');
    expect(engine.getState().earlierOrder).toBe(false);
    expect(engine.getState().attempt?.orders).toHaveLength(1);
    expect(sim.orders).toHaveLength(1);
    expect(count('CheckoutAttempt')).toBe(1);
  });

  it('sends the confirm again, with backoff, when it never reached Core', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    sim.cutOff('CheckoutConfirm');
    await engine.confirm();
    expect(engine.getState().phase).toBe('reconciling');
    const sent = count('CheckoutConfirm');

    // Core says open, the confirm is sent again and is cut off again: no tight loop, a new wait.
    tick();
    // The engine is done with this round once it waits again, however slow the machine.
    await untilWaiting();
    expect(engine.getState().phase).toBe('reconciling');
    expect(count('CheckoutConfirm')).toBe(sent * 2);
    expect(timers.size).toBe(1);
    expect(sim.orders).toHaveLength(0);

    sim.reconnect('CheckoutConfirm');
    tick();
    await until(engine, 'committed');
    expect(sim.orders).toHaveLength(1);
  });
});

describe('T4: the bag changes elsewhere while the order is being placed', () => {
  it('places nothing, says the bag changed, fetches the bag fresh, and never sends that attempt again', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    sim.beforeHandling('CheckoutConfirm', () => {
      sim.cart = [...sim.cart, line('b')];
    });
    await engine.confirm();
    expect(engine.getState()).toMatchObject({
      phase: 'closed',
      ended: { status: 'REJECTED', reason: 'CART_CHANGED' },
    });
    expect(sim.orders).toHaveLength(0);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(store.read()?.phase).toBe('closed');

    await engine.confirm();
    expect(count('CheckoutConfirm')).toBe(1);
  });
});

describe('T5: Stop this order while unsure', () => {
  it('shows the order, never "stopped", when Core had already placed it', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    sim.loseAnswers('CheckoutConfirm');
    await engine.confirm();
    sim.answerAgain('CheckoutConfirm');

    await engine.stop();
    expect(engine.getState()).toMatchObject({ phase: 'committed', earlierOrder: true, ended: null });
    expect(sim.orders).toHaveLength(1);
  });

  it('says stopped when Core cancelled it, and places nothing', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    const attemptId = engine.getState().attempt!.id;
    sim.cutOff('CheckoutConfirm');
    await engine.confirm();
    expect(engine.getState().phase).toBe('reconciling');

    await engine.stop();
    expect(engine.getState()).toMatchObject({
      phase: 'closed',
      ended: { status: 'CANCELLED', reason: 'CANCELLED_BY_CUSTOMER' },
    });
    expect(sim.statusOf(attemptId)).toBe('CANCELLED');
    expect(timers.size).toBe(0);
    expect(sim.orders).toHaveLength(0);
  });

  it('does not say stopped while Core cannot be reached', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    sim.network.down = true;
    await engine.stop();
    expect(engine.getState().phase).toBe('reconciling');
    expect(engine.getState().ended).toBeNull();
  });
});

describe('T6: a start key Core already knows for another checkout (idempotency_conflict)', () => {
  it('cancels the attempt Core named, then starts again with a new key', async () => {
    const named = sim.seedAttempt('key-1', 'address-2|COD');
    const engine = engineFor(sim);
    await engine.start(COD);
    expect(sim.calls.slice(0, 3)).toEqual(['CheckoutStart', 'CheckoutCancel', 'CheckoutStart']);
    expect(sim.statusOf(named)).toBe('CANCELLED');
    expect(engine.getState().phase).toBe('open');
    expect(engine.getState().attempt?.id).not.toBe(named);
    expect(store.read()?.startKey).toBe('key-2');
  });

  it('shows the earlier order, and starts nothing new, when the named attempt had placed one', async () => {
    sim.seedAttempt('key-1', 'address-2|COD', 'COMMITTED');
    const engine = engineFor(sim);
    await engine.start(COD);
    expect(engine.getState()).toMatchObject({ phase: 'committed', earlierOrder: true });
    expect(count('CheckoutStart')).toBe(1);
    expect(sim.orders).toHaveLength(1);
  });
});

describe('T7: the app is closed while an order is being placed', () => {
  it('on reopening, asks Core and shows the order that was placed', async () => {
    const before = engineFor(sim);
    await before.start(COD);
    sim.loseAnswers('CheckoutConfirm');
    await before.confirm();
    before.dispose();
    sim.answerAgain('CheckoutConfirm');

    const after = engineFor(sim);
    await after.resume();
    expect(after.getState().phase).toBe('committed');
    expect(sim.orders).toHaveLength(1);
  });

  it('shows an order it had already recorded as the earlier one, not as just placed', async () => {
    const before = engineFor(sim);
    await before.start(COD);
    await before.confirm();
    // Closed on the result screen: never acknowledged, so the pointer is still `committed`.
    before.dispose();
    expect(store.read()?.phase).toBe('committed');

    sim.cart = [line('b')];
    const after = engineFor(sim);
    await after.resume();
    expect(after.getState()).toMatchObject({ phase: 'committed', earlierOrder: true });
    expect(sim.orders).toHaveLength(1);
  });

  it('still shows it as the earlier one when Core is only reached on a later try', async () => {
    const before = engineFor(sim);
    await before.start(COD);
    await before.confirm();
    before.dispose();

    sim.network.down = true;
    const after = engineFor(sim);
    await after.resume();
    expect(after.getState()).toMatchObject({ phase: 'reconciling', orderSent: false });
    sim.network.down = false;
    tick();
    await until(after, 'committed');
    expect(after.getState().earlierOrder).toBe(true);
  });

  it('keeps the pointer through sign-out, and places the order once on the next sign-in', async () => {
    const before = engineFor(sim);
    await before.start(COD);
    sim.cutOff('CheckoutConfirm');
    await before.confirm();
    before.dispose();
    expect(store.read()?.phase).toBe('confirming');

    sim.reconnect('CheckoutConfirm');
    const after = engineFor(sim);
    await after.resume();
    expect(after.getState().phase).toBe('committed');
    expect(sim.orders).toHaveLength(1);
  });
});

describe('the other rules of the gate', () => {
  it('fences the attempt on review before a new start (rule 1)', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    const first = engine.getState().attempt!.id;
    await engine.start(UPI);
    expect(sim.calls).toEqual(['CheckoutStart', 'CheckoutCancel', 'CheckoutStart']);
    expect(sim.statusOf(first)).toBe('CANCELLED');
    expect(engine.getState().attempt).toMatchObject({ status: 'OPEN', paymentMethod: 'UPI_ON_DELIVERY' });
  });

  it('never shows a review it replaces as ended, since the person did not end it', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    const phases: string[] = [];
    engine.subscribe(() => phases.push(engine.getState().phase));
    await engine.start(UPI);
    expect(phases).not.toContain('closed');
    expect(engine.getState().previousEnd).toBeNull();
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('runs a request asked for while another is on its way, after it, instead of dropping it', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    sim.beforeHandling('CheckoutConfirm', () => {
      sim.cart = [...sim.cart, line('b')];
    });
    const confirming = engine.confirm();
    const quoting = engine.start(COD);
    await Promise.all([confirming, quoting]);
    expect(engine.getState()).toMatchObject({
      phase: 'open',
      previousEnd: { status: 'REJECTED', reason: 'CART_CHANGED' },
      attempt: { totalPaise: 199_800 },
    });
  });

  it('marks an order as on its way only between Place order and its answer', async () => {
    const engine = engineFor(sim);
    sim.loseAnswers('CheckoutStart');
    await engine.start(COD);
    expect(engine.getState()).toMatchObject({ phase: 'reconciling', orderSent: false });
    sim.answerAgain('CheckoutStart');
    tick();
    await until(engine, 'open');

    sim.cutOff('CheckoutConfirm');
    await engine.confirm();
    expect(engine.getState()).toMatchObject({ phase: 'reconciling', orderSent: true });
    sim.reconnect('CheckoutConfirm');
    tick();
    await until(engine, 'committed');
    expect(engine.getState().orderSent).toBe(false);
  });

  it('after a restart, still marks an unanswered Place order as on its way', async () => {
    const before = engineFor(sim);
    await before.start(COD);
    sim.cutOff('CheckoutConfirm');
    await before.confirm();
    before.dispose();

    sim.network.down = true;
    const after = engineFor(sim);
    await after.resume();
    expect(after.getState()).toMatchObject({ phase: 'reconciling', orderSent: true });
  });

  it('treats an expired attempt as final: closed, never resent (rule 3)', async () => {
    const engine = engineFor(sim);
    await engine.start(COD);
    sim.expireOpen();
    await engine.confirm();
    expect(engine.getState()).toMatchObject({ phase: 'closed', ended: { status: 'EXPIRED', reason: 'EXPIRED' } });
    expect(count('CheckoutConfirm')).toBe(1);
  });

  it('says why when Core refuses to start, and keeps no pointer', async () => {
    sim.cart = [];
    const engine = engineFor(sim);
    await engine.start(COD);
    expect(engine.getState().phase).toBe('idle');
    expect(engine.getState().failure?.code).toBe('cart_empty');
    expect(store.read()).toBeNull();
  });

  it('keeps what the review asked from with what it asked for, through a refusal, and never sends it', async () => {
    const sent: string[] = [];
    const engine = engineFor({
      ...sim,
      fetch: ((url: string, init?: RequestInit) => {
        sent.push(String(init?.body));
        return sim.fetch(url, init);
      }) as typeof fetch,
    });
    await engine.start(COD, 'home as it was');
    expect(engine.getState()).toMatchObject({ phase: 'open', requested: COD, requestedFrom: 'home as it was' });
    expect(sent.join()).not.toContain('home as it was');

    // A new request replaces both; one without a record keeps none.
    await engine.start(UPI);
    expect(engine.getState()).toMatchObject({ phase: 'open', requested: UPI, requestedFrom: null });

    // Refused: both kept, so the same request is not made again by itself; forgotten together.
    sim.cart = [];
    await engine.start(COD, 'home as it was');
    expect(engine.getState()).toMatchObject({ phase: 'idle', requested: COD, requestedFrom: 'home as it was' });
    engine.dismissFailure();
    expect(engine.getState()).toMatchObject({ requested: null, requestedFrom: null });
  });

  it('finds the attempt by its key when the answer to a start was lost', async () => {
    const engine = engineFor(sim);
    sim.loseAnswers('CheckoutStart');
    await engine.start(COD);
    expect(engine.getState().phase).toBe('reconciling');
    sim.answerAgain('CheckoutStart');
    tick();
    await until(engine, 'open');
    expect(count('CheckoutAttemptByKey')).toBe(1);
    expect(store.read()).toMatchObject({ phase: 'open', attemptId: engine.getState().attempt?.id });
  });

  it('goes back to idle when the start never reached Core', async () => {
    const engine = engineFor(sim);
    sim.network.down = true;
    await engine.start(COD);
    expect(engine.getState().phase).toBe('reconciling');
    sim.network.down = false;
    tick();
    await until(engine, 'idle');
    expect(store.read()).toBeNull();
  });

  it("clears an attempt Core does not know for this person (another customer's is not_found)", async () => {
    store.write({ startKey: 'key-x', attemptId: 'someone-elses', phase: 'confirming', updatedAt: 1 });
    const engine = engineFor(sim);
    await engine.resume();
    expect(engine.getState().phase).toBe('idle');
    expect(store.read()).toBeNull();
    expect(count('CheckoutConfirm')).toBe(0);
  });
});
