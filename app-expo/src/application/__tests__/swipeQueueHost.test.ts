/** The host on real SQLite: one identity's queue open at a time, its swipes sent only as itself. */
import type { ApolloClient } from '@apollo/client';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { createSwipeRepository, type SwipeFlusher } from '../../features/feed';
import { newSwipeEvent, SOFT_LIMIT_OPEN } from '../../features/feed/swipe-events/domain/queue';
import type { Database } from '../../infrastructure/storage/userDb';
import { openUserDb } from '../../infrastructure/storage/userDb';
import type { SessionState } from '../../session/domain/session';
import { fakeUserDbPlatform } from '../../test/fakeUserDbPlatform';
import { createSwipeQueueHost, OPEN_RETRY_BASE_MS } from '../swipeQueueHost';

let dir: string;
let state: SessionState;
let client: ApolloClient;
let listeners: Set<() => void>;
let flushers: {
  uid: string;
  client: ApolloClient;
  flusher: jest.Mocked<SwipeFlusher>;
  onDrained: () => void;
}[];
let opened: { uid: string; db: Database }[];
let seq = 0;

function setState(next: SessionState, nextClient = client) {
  state = next;
  client = nextClient;
  listeners.forEach((listener) => listener());
}

const fakeClient = (name: string) => ({ name }) as unknown as ApolloClient;

function swipe(productId = 'p1') {
  seq += 1;
  return newSwipeEvent({
    clientEventId: `e${seq}`,
    productId,
    action: 'LIKE',
    slateId: null,
    position: 0,
    dwellMs: 10,
    now: seq,
  });
}

function build(
  openDatabase?: (uid: string) => Promise<Database>,
  onDatabaseOpen?: (db: Database, client: ApolloClient) => () => void,
) {
  const platform = fakeUserDbPlatform(dir).platform;
  return createSwipeQueueHost({
    lifecycle: {
      getSnapshot: () => ({ state, client }),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    openDatabase:
      openDatabase ??
      (async (uid) => {
        const { db } = await openUserDb(platform, uid, 'none', jest.fn());
        opened.push({ uid, db });
        return db;
      }),
    createRepository: createSwipeRepository,
    createFlusher: (_repository, flusherClient, onDrained) => {
      const flusher = {
        start: jest.fn(() => Promise.resolve()),
        swiped: jest.fn(),
        flush: jest.fn(() => Promise.resolve()),
        stop: jest.fn(),
      };
      flushers.push({ uid: (state as { uid: string }).uid, client: flusherClient, flusher, onDrained });
      return flusher;
    },
    onDatabaseOpen,
    log: { error: jest.fn() },
  });
}

/** No swipe is answered this late, so only swipes still waiting are listed. */
const WAITING_ONLY = Number.MAX_SAFE_INTEGER;

/** Lets the database open (an awaited promise) finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'host-'));
  state = { status: 'initializing' };
  client = fakeClient('none');
  listeners = new Set();
  flushers = [];
  opened = [];
});

afterEach(() => {
  setState({ status: 'unauthenticated' });
  rmSync(dir, { recursive: true, force: true });
});

describe('swipe queue host', () => {
  it('has no queue before anyone is signed in, and keeps no swipe then', async () => {
    const host = build();
    await settle();
    expect(host.isReady()).toBe(false);
    expect(host.record(swipe())).toBe('unavailable');
  });

  it("opens the identity's queue, starts its flusher with that identity's client, and takes swipes", async () => {
    const host = build();
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    expect(host.isReady()).toBe(true);
    expect(flushers).toHaveLength(1);
    expect(flushers[0]?.client).toEqual({ name: 'A' });
    expect(flushers[0]?.flusher.start).toHaveBeenCalled();

    expect(host.record(swipe('p9'))).toBe('queued');
    expect(flushers[0]?.flusher.swiped).toHaveBeenCalledTimes(1);
    expect(host.swipedProductIds(WAITING_ONLY)).toEqual(new Set(['p9']));
  });

  it('keeps the same queue when a guest signs up, because the uid does not change', async () => {
    build();
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    setState({ status: 'upgrading', uid: 'A' });
    setState({ status: 'customer', uid: 'A' });
    await settle();
    expect(opened).toHaveLength(1);
    expect(flushers[0]?.flusher.stop).not.toHaveBeenCalled();
  });

  it('stays open while the identity is leaving, so it can still send', async () => {
    const host = build();
    setState({ status: 'customer', uid: 'A' }, fakeClient('A'));
    await settle();
    setState({ status: 'leaving', uid: 'A', reason: 'sign_out' });
    expect(host.isReady()).toBe(true);
    await host.flush();
    expect(flushers[0]?.flusher.flush).toHaveBeenCalled();
  });

  it("closes one identity's queue before opening the next, and never shows one's swipes to the other", async () => {
    const host = build();
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    host.record(swipe('a-product'));

    setState({ status: 'initializing' }, fakeClient('none'));
    expect(host.isReady()).toBe(false);
    expect(flushers[0]?.flusher.stop).toHaveBeenCalled();

    setState({ status: 'customer', uid: 'B' }, fakeClient('B'));
    await settle();
    expect(flushers[1]?.client).toEqual({ name: 'B' });
    expect(host.swipedProductIds(WAITING_ONLY)).toEqual(new Set());
  });

  it("attaches others (checkout) to each identity's database with its client, and detaches them before it closes", async () => {
    const events: string[] = [];
    build(undefined, (db, attachedClient) => {
      const name = (attachedClient as unknown as { name: string }).name;
      events.push(`attach ${name}`);
      const close = db.closeSync.bind(db);
      db.closeSync = () => {
        events.push(`close ${name}`);
        close();
      };
      return () => events.push(`detach ${name}`);
    });
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    setState({ status: 'customer', uid: 'B' }, fakeClient('B'));
    await settle();
    expect(events).toEqual(['attach A', 'detach A', 'close A', 'attach B']);
  });

  it("keeps the first identity's unsent swipes for when it comes back", async () => {
    const host = build();
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    host.record(swipe('kept'));
    setState({ status: 'initializing' });
    setState({ status: 'guest', uid: 'A' }, fakeClient('A2'));
    await settle();
    expect(host.swipedProductIds(WAITING_ONLY)).toEqual(new Set(['kept']));
  });

  it('closes a database that finishes opening after its identity has gone', async () => {
    let finish: ((db: Database) => void) | undefined;
    const late = { closeSync: jest.fn() } as unknown as Database;
    const host = build(() => new Promise((resolve) => (finish = resolve)));
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    setState({ status: 'initializing' });
    finish?.(late);
    await settle();
    expect(late.closeSync).toHaveBeenCalled();
    expect(host.isReady()).toBe(false);
    expect(flushers).toHaveLength(0);
  });

  it('pauses at the soft limit and resumes once a sending round has emptied the queue', async () => {
    const host = build();
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    for (let i = 0; i < SOFT_LIMIT_OPEN; i += 1) host.record(swipe(`p${i}`));
    expect(host.capacity()).toBe('paused');

    const listener = jest.fn();
    host.subscribe(listener);
    opened[0]?.db.runSync("UPDATE swipe_events SET state = 'recorded', decided_at = 1;");
    flushers[0]?.onDrained();
    expect(host.capacity()).toBe('ok');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("tells round listeners after each sending round, without redrawing the deck, and counts this identity's likes", async () => {
    const host = build();
    expect(host.likeProgress(0)).toEqual({ saving: 0, notKept: 0 });
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    host.record(swipe('p1'));
    host.record(swipe('p2'));
    expect(host.likeProgress(0)).toEqual({ saving: 2, notKept: 0 });

    const deck = jest.fn();
    const liked = jest.fn();
    host.subscribe(deck);
    const stop = host.subscribeRounds(liked);
    opened[0]?.db.runSync("UPDATE swipe_events SET state = 'skipped', decided_at = 5 WHERE product_id = 'p1';");
    flushers[0]?.onDrained();
    expect(liked).toHaveBeenCalledTimes(1);
    expect(deck).not.toHaveBeenCalled();
    expect(host.likeProgress(5)).toEqual({ saving: 1, notKept: 1 });

    stop();
    flushers[0]?.onDrained();
    expect(liked).toHaveBeenCalledTimes(1);
  });

  describe('a database that could not be opened', () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] }));
    afterEach(() => jest.useRealTimers());

    const full = () => Promise.reject(new Error('database or disk is full'));
    const database = () => openUserDb(fakeUserDbPlatform(dir).platform, 'A', 'none', jest.fn()).then((o) => o.db);

    it('is tried again while that identity is on, waiting longer each time', async () => {
      const openDatabase = jest.fn<Promise<Database>, [string]>(full);
      const host = build(openDatabase);
      setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
      await settle();
      expect(host.isReady()).toBe(false);

      jest.advanceTimersByTime(OPEN_RETRY_BASE_MS);
      await settle();
      expect(openDatabase).toHaveBeenCalledTimes(2);

      // Twice as long before the third try.
      openDatabase.mockImplementation(database);
      jest.advanceTimersByTime(OPEN_RETRY_BASE_MS);
      expect(openDatabase).toHaveBeenCalledTimes(2);
      jest.advanceTimersByTime(OPEN_RETRY_BASE_MS);
      await settle();
      await settle();
      expect(host.isReady()).toBe(true);
      expect(host.record(swipe())).toBe('queued');
      expect(flushers[0]?.client).toEqual({ name: 'A' });
    });

    it('is not tried again once that identity has gone', async () => {
      const openDatabase = jest.fn<Promise<Database>, [string]>(full);
      build(openDatabase);
      setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
      await settle();
      setState({ status: 'unauthenticated' });
      jest.advanceTimersByTime(60_000);
      expect(openDatabase).toHaveBeenCalledTimes(1);
    });
  });

  it('tells listeners when the queue opens and closes', async () => {
    const host = build();
    const listener = jest.fn();
    host.subscribe(listener);
    setState({ status: 'guest', uid: 'A' }, fakeClient('A'));
    await settle();
    expect(listener).toHaveBeenCalledTimes(1);
    setState({ status: 'initializing' });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
