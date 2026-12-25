import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { LikeProgress } from '../domain/queue';
import { SwipeQueueProvider, useLikeProgress, type SwipeQueue } from '../SwipeQueueContext';

function fakeQueue() {
  const rounds = new Set<() => void>();
  const changes = new Set<() => void>();
  const state = { ready: true, progress: { saving: 0, notKept: 0 } as LikeProgress, askedSince: [] as number[] };
  const queue: SwipeQueue = {
    subscribe: (listener) => {
      changes.add(listener);
      return () => changes.delete(listener);
    },
    subscribeRounds: (listener) => {
      rounds.add(listener);
      return () => rounds.delete(listener);
    },
    isReady: () => state.ready,
    record: () => 'queued',
    swipedProductIds: () => new Set(),
    capacity: () => 'ok',
    flush: async () => undefined,
    likeProgress: (since) => {
      state.askedSince.push(since);
      return state.progress;
    },
  };
  return {
    queue,
    state,
    round: () => rounds.forEach((listener) => listener()),
    change: () => changes.forEach((listener) => listener()),
  };
}

async function track(q: ReturnType<typeof fakeQueue>, since: number) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SwipeQueueProvider queue={q.queue}>{children}</SwipeQueueProvider>
  );
  return renderHook(({ from }: { from: number }) => useLikeProgress(from), { wrapper, initialProps: { from: since } });
}

describe('useLikeProgress', () => {
  it('reads the counts at once, again after each sending round, and from the time it is given', async () => {
    const q = fakeQueue();
    q.state.progress = { saving: 3, notKept: 0 };
    const { result, rerender } = await track(q, 100);
    expect(result.current).toEqual({ saving: 3, notKept: 0 });
    expect(q.state.askedSince).toContain(100);

    q.state.progress = { saving: 1, notKept: 1 };
    await act(async () => q.round());
    expect(result.current).toEqual({ saving: 1, notKept: 1 });

    await rerender({ from: 200 });
    expect(q.state.askedSince.at(-1)).toBe(200);
  });

  it('shows nothing saving while no queue is open, and reads again when one opens', async () => {
    const q = fakeQueue();
    q.state.ready = false;
    q.state.progress = { saving: 4, notKept: 0 };
    const { result } = await track(q, 0);
    expect(result.current).toEqual({ saving: 0, notKept: 0 });
    q.state.ready = true;
    await act(async () => q.change());
    expect(result.current).toEqual({ saving: 4, notKept: 0 });
  });
});
