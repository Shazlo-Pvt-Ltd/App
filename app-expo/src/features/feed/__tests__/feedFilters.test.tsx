import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import type { CollectionMemory } from '../deck/collectionMemory';
import { DEFAULT_FILTERS, type FeedCollection, type FeedFilters } from '../domain/filters';
import { createFeedFiltersStore, useFeedFilters, type FeedFiltersStore } from '../hooks/useFeedFilters';

let mockSession: { status: string; uid?: string } = { status: 'initializing' };
jest.mock('../../../session/SessionProvider', () => ({ useSessionState: () => mockSession }));

/** Each person's last collection on this phone, as the device memory keeps it. */
function fakeMemory(initial: Record<string, FeedCollection> = {}) {
  const remembered = new Map(Object.entries(initial));
  const memory = {
    remembered,
    read: jest.fn((uid: string) => remembered.get(uid) ?? null),
    write: jest.fn((uid: string, collection: FeedCollection) => void remembered.set(uid, collection)),
    forget: jest.fn((uid: string) => void remembered.delete(uid)),
  } satisfies CollectionMemory & { remembered: Map<string, FeedCollection> };
  return memory;
}

const priced: FeedFilters = { ...DEFAULT_FILTERS, minPricePaise: 50_000, categories: ['kurtas'] };

beforeEach(() => {
  mockSession = { status: 'initializing' };
});

describe('the feed filters store', () => {
  it('starts with no one, on WOMEN, unsettled, with nothing picked', () => {
    const store = createFeedFiltersStore(fakeMemory());

    expect(store.getSnapshot()).toEqual({ uid: null, filters: DEFAULT_FILTERS, settled: false });
  });

  it('opens a person on their remembered collection, settled, so Me.gender is then ignored', () => {
    const memory = fakeMemory({ u1: 'MEN' });
    const store = createFeedFiltersStore(memory);

    store.bindIdentity('u1');
    expect(store.getSnapshot()).toEqual({ uid: 'u1', filters: { ...DEFAULT_FILTERS, gender: 'MEN' }, settled: true });

    store.seedGender('u1', 'WOMEN');
    expect(store.getSnapshot().filters.gender).toBe('MEN');
  });

  it('carries a pick made before anyone was signed in over to the first person, and writes it for them', () => {
    const memory = fakeMemory();
    const store = createFeedFiltersStore(memory);

    store.chooseGender('MEN');
    // No one to remember it for yet.
    expect(memory.write).not.toHaveBeenCalled();

    store.bindIdentity('u1');
    expect(store.getSnapshot()).toMatchObject({ uid: 'u1', settled: true, filters: { gender: 'MEN' } });
    expect(memory.write).toHaveBeenLastCalledWith('u1', 'MEN');
  });

  it('starts another person with nothing remembered on WOMEN, unsettled, with no picks', () => {
    const memory = fakeMemory();
    const store = createFeedFiltersStore(memory);
    store.bindIdentity('u1');
    store.setFilters({ ...priced, gender: 'MEN' });

    store.bindIdentity('u2');

    expect(store.getSnapshot()).toEqual({ uid: 'u2', filters: DEFAULT_FILTERS, settled: false });
  });

  it('keeps every pick for the same person, as when a guest signs up', () => {
    const store = createFeedFiltersStore(fakeMemory());
    store.bindIdentity('g1');
    store.setFilters(priced);
    const before = store.getSnapshot();

    store.bindIdentity('g1');

    expect(store.getSnapshot()).toBe(before);
    expect(store.getSnapshot().filters).toBe(priced);
  });

  it('ignores no one being signed in, as while leaving or before a fresh guest', () => {
    const store = createFeedFiltersStore(fakeMemory());
    store.bindIdentity('u1');
    store.setFilters(priced);
    const before = store.getSnapshot();

    store.bindIdentity(null);

    expect(store.getSnapshot()).toBe(before);
  });

  it('settles and writes the collection the person picks, All included', () => {
    const memory = fakeMemory();
    const store = createFeedFiltersStore(memory);
    store.bindIdentity('u1');
    expect(memory.write).not.toHaveBeenCalled();

    store.chooseGender('MEN');
    expect(store.getSnapshot()).toMatchObject({ settled: true, filters: { gender: 'MEN' } });
    expect(memory.write).toHaveBeenLastCalledWith('u1', 'MEN');

    store.chooseGender('ALL');
    expect(memory.write).toHaveBeenLastCalledWith('u1', 'ALL');
  });

  it('settles on the same collection picked again while unsettled, as the top bar did', () => {
    const memory = fakeMemory();
    const store = createFeedFiltersStore(memory);
    store.bindIdentity('u1');

    store.chooseGender('WOMEN');

    expect(store.getSnapshot().settled).toBe(true);
    expect(memory.write).toHaveBeenLastCalledWith('u1', 'WOMEN');
  });

  it('settles on Show results only when the collection changed, and keeps the other picks either way', () => {
    const memory = fakeMemory();
    const store = createFeedFiltersStore(memory);
    store.bindIdentity('u1');

    store.setFilters(priced);
    expect(store.getSnapshot()).toEqual({ uid: 'u1', filters: priced, settled: false });
    expect(memory.write).not.toHaveBeenCalled();

    const all: FeedFilters = { ...priced, gender: 'ALL' };
    store.setFilters(all);
    expect(store.getSnapshot()).toEqual({ uid: 'u1', filters: all, settled: true });
    expect(memory.write).toHaveBeenLastCalledWith('u1', 'ALL');
  });

  it('takes Me.gender once, only for the person bound, never after a pick, and writes it', () => {
    const memory = fakeMemory();
    const store = createFeedFiltersStore(memory);
    store.bindIdentity('u1');
    store.setFilters(priced);

    // Someone who has since left.
    store.seedGender('u0', 'MEN');
    expect(store.getSnapshot().settled).toBe(false);

    store.seedGender('u1', 'MEN');
    expect(store.getSnapshot()).toEqual({ uid: 'u1', filters: { ...priced, gender: 'MEN' }, settled: true });
    expect(memory.write).toHaveBeenLastCalledWith('u1', 'MEN');

    // Once: a second answer changes nothing.
    store.seedGender('u1', 'WOMEN');
    expect(store.getSnapshot().filters.gender).toBe('MEN');

    // Never over a pick.
    const other = createFeedFiltersStore(fakeMemory());
    other.bindIdentity('u2');
    other.chooseGender('WOMEN');
    other.seedGender('u2', 'MEN');
    expect(other.getSnapshot().filters.gender).toBe('WOMEN');
  });

  it('peeks without changing anything, gives the same object until something changes, and binds that very object', () => {
    const memory = fakeMemory({ u2: 'MEN' });
    const store = createFeedFiltersStore(memory);
    store.bindIdentity('u1');
    const listener = jest.fn();
    store.subscribe(listener);
    const before = store.getSnapshot();

    const first = store.peek('u2');
    expect(store.peek('u2')).toBe(first);
    expect(first).toEqual({ uid: 'u2', filters: { ...DEFAULT_FILTERS, gender: 'MEN' }, settled: true });
    expect(store.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(memory.write).not.toHaveBeenCalled();
    // The person bound now peeks as they are.
    expect(store.peek('u1')).toBe(before);

    store.chooseGender('ALL');
    const after = store.peek('u2');
    expect(after).not.toBe(first);
    expect(after).toEqual(first);

    store.bindIdentity('u2');
    expect(store.getSnapshot()).toBe(after);
  });

  it('tells its listeners only when something changed', () => {
    const store = createFeedFiltersStore(fakeMemory());
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    store.bindIdentity('u1');
    store.chooseGender('MEN');
    expect(listener).toHaveBeenCalledTimes(2);

    store.chooseGender('MEN');
    store.bindIdentity('u1');
    store.bindIdentity(null);
    store.setFilters(store.getSnapshot().filters);
    store.seedGender('u1', 'WOMEN');
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    store.chooseGender('WOMEN');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('useFeedFilters', () => {
  /** Records the filters each render saw, with the person they were for. */
  function Probe({ store, seen }: { store: FeedFiltersStore; seen: { uid: string | null; gender: string }[] }) {
    const { uid, filters, settled } = useFeedFilters(store);
    seen.push({ uid, gender: filters.gender });
    return <Text>{`${uid ?? 'none'} ${filters.gender} ${settled ? 'settled' : 'open'}`}</Text>;
  }

  it("gives a new person their own filters from the first render after they sign in, never the last person's", async () => {
    const memory = fakeMemory({ u2: 'MEN' });
    const store = createFeedFiltersStore(memory);
    const seen: { uid: string | null; gender: string }[] = [];
    mockSession = { status: 'customer', uid: 'u1' };
    const view = await render(<Probe store={store} seen={seen} />);
    expect(store.getSnapshot().uid).toBe('u1');
    await act(async () => store.chooseGender('ALL'));
    expect(view.getByText('u1 ALL settled')).toBeTruthy();

    seen.length = 0;
    mockSession = { status: 'customer', uid: 'u2' };
    await view.rerender(<Probe store={store} seen={seen} />);

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((each) => each.uid === 'u2' && each.gender === 'MEN')).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ uid: 'u2', filters: { gender: 'MEN' } });
    expect(view.getByText('u2 MEN settled')).toBeTruthy();
  });

  it('keeps showing the bound person while no one is signed in', async () => {
    const store = createFeedFiltersStore(fakeMemory());
    const seen: { uid: string | null; gender: string }[] = [];
    mockSession = { status: 'customer', uid: 'u1' };
    const view = await render(<Probe store={store} seen={seen} />);
    await act(async () => store.chooseGender('MEN'));

    mockSession = { status: 'unauthenticated' };
    await view.rerender(<Probe store={store} seen={seen} />);

    expect(view.getByText('u1 MEN settled')).toBeTruthy();
    expect(store.getSnapshot().uid).toBe('u1');
  });

  it('renders again only when the filters change', async () => {
    const store = createFeedFiltersStore(fakeMemory());
    const seen: { uid: string | null; gender: string }[] = [];
    mockSession = { status: 'guest', uid: 'g1' };
    await render(<Probe store={store} seen={seen} />);
    const settledRenders = seen.length;

    await act(async () => {
      store.bindIdentity('g1');
      store.bindIdentity(null);
      store.seedGender('someone-else', 'MEN');
    });
    expect(seen).toHaveLength(settledRenders);

    await act(async () => store.chooseGender('MEN'));
    expect(seen).toHaveLength(settledRenders + 1);
    expect(seen[seen.length - 1]).toEqual({ uid: 'g1', gender: 'MEN' });
  });
});
