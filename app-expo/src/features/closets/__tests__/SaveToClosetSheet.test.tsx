import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import type { CardProduct } from '../../../ui';
import { CLOSET_ADD_ITEM, CLOSET_CREATE, CLOSETS, useClosets } from '../api/closets';
import { SaveToClosetSheet } from '../components/SaveToClosetSheet';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostTree,
} from '../../../test/theme';

beforeAll(() => {
  initI18n();
});

const piece: CardProduct = {
  id: 'p1',
  title: 'Denim Boyfriend Shorts',
  brandName: 'Kalki Studio',
  vendor: { name: 'Kalki Studio' },
  images: [{ url: 'https://img.example/p1.jpg', position: 0 }],
  variants: [{ id: 'v1', size: null, pricePaise: 99_900, mrpPaise: 149_900, inStock: true }],
  minPricePaise: 99_900,
  buyable: true,
};

const member = (id: string, firstName: string, role: string) => ({ __typename: 'ClosetMember', id, firstName, role });
const closet = (id: string, name: string, role: string, items: string[] = []) => ({
  __typename: 'Closet',
  id,
  name,
  itemCount: items.length,
  members: [member('me', 'Riya', role), member('u2', 'Priya', 'OWNER')],
  items: items.map((itemId) => ({ __typename: 'Product', id: itemId, images: [] })),
});

const list = (closets: object[]): MockedResponse => ({
  request: { query: CLOSETS },
  result: { data: { me: { __typename: 'Me', id: 'me' }, closets } },
});

const diwali = closet('c1', 'Diwali looks', 'OWNER');
const office = closet('c2', 'Office wear', 'EDITOR', ['p1']);
const theirs = closet('c3', 'Priya picks', 'VIEWER');

const onDone = jest.fn();
const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <SaveToClosetSheet product={piece} onDone={onDone} />
    </MockedProvider>,
  );

type Element = ReturnType<typeof screen.getByTestId>;

/** The host Modal around a sheet, which receives Android's Back as 'requestClose'. */
function modalOf(element: Element): Element {
  let node: Element | null = element;
  while (node && node.type !== 'Modal') node = node.parent;
  if (!node) throw new Error('No Modal around the sheet');
  return node;
}

beforeEach(() => jest.clearAllMocks());

describe('Save to closet', () => {
  it('heads the sheet with the piece: its title and price only', async () => {
    await open([list([diwali])]);
    await screen.findByRole('checkbox', { name: 'Save to Diwali looks' });
    expect(screen.getByRole('header', { name: 'Save to closet' })).toBeTruthy();
    expect(screen.getByText('Denim Boyfriend Shorts · ₹999')).toBeTruthy();
    // The design leaves out the MRP and the % off here.
    expect(screen.queryByText(/1,499/)).toBeNull();
    expect(screen.queryByText(/% off/)).toBeNull();
  });

  it('shows who is in each closet, or a lock when it is only theirs', async () => {
    const mine = { ...closet('c4', 'Weekend', 'OWNER', ['p7', 'p8']), members: [member('me', 'Riya', 'OWNER')] };
    await open([list([diwali, mine])]);
    await screen.findByRole('checkbox', { name: 'Save to Weekend' });
    expect(screen.getByText('0 items')).toBeTruthy();
    expect(screen.getByText('2 items')).toBeTruthy();
    // One initial per face (Core gives first names only); the faces are hidden from screen readers.
    expect(screen.getByText('R', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('P', { includeHiddenElements: true })).toBeTruthy();
  });

  it('lists only closets the person can add to, and marks one already holding the piece', async () => {
    await open([list([diwali, office, theirs])]);
    expect(await screen.findByRole('checkbox', { name: 'Save to Diwali looks' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Save to closet' })).toBeTruthy();
    expect(
      screen.getByRole('checkbox', { name: 'Office wear. Already saved here' }).props.accessibilityState,
    ).toMatchObject({
      checked: true,
      disabled: true,
    });
    expect(screen.queryByText('Priya picks')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save to 0 closets' })).toBeDisabled();
    // A tap on it changes nothing: it stays ticked and is not counted.
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Office wear. Already saved here' }));
    expect(screen.getByRole('button', { name: 'Save to 0 closets' })).toBeDisabled();
  });

  it('ticks and unticks a closet, counting it in Save', async () => {
    await open([list([diwali, closet('c5', 'Office wear', 'EDITOR')])]);
    const box = await screen.findByRole('checkbox', { name: 'Save to Diwali looks' });
    await fireEvent.press(box);
    expect(box.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Save to Office wear' }));
    expect(screen.getByRole('button', { name: 'Save to 2 closets' })).toBeEnabled();
    await fireEvent.press(box);
    expect(screen.getByRole('checkbox', { name: 'Save to Diwali looks' }).props.accessibilityState).toMatchObject({
      checked: false,
    });
    expect(screen.getByRole('button', { name: 'Save to 1 closet' })).toBeEnabled();
  });

  it('saves to the closets ticked, and says where', async () => {
    await open([
      list([diwali, office]),
      {
        request: { query: CLOSET_ADD_ITEM, variables: { closetIds: ['c1'], productId: 'p1' } },
        result: { data: { closetAddItem: [{ __typename: 'Closet', id: 'c1', itemCount: 1 }] } },
      },
      list([closet('c1', 'Diwali looks', 'OWNER', ['p1']), office]),
    ]);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Save to Diwali looks' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save to 1 closet' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith({
        saved: true,
        count: 1,
        name: 'Diwali looks',
        message: 'Saved to Diwali looks',
      }),
    );
  });

  it('closes unsaved', async () => {
    await open([list([diwali])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Close' }));
    expect(onDone).toHaveBeenCalledWith({ saved: false, count: 0, name: null, message: null });
  });

  it('closes unsaved from a tap on the scrim, and from Back', async () => {
    await open([list([diwali])]);
    await screen.findByRole('checkbox', { name: 'Save to Diwali looks' });
    await fireEvent.press(screen.getByTestId('save-to-closet-sheet-scrim', { includeHiddenElements: true }));
    expect(onDone).toHaveBeenCalledWith({ saved: false, count: 0, name: null, message: null });
    onDone.mockClear();
    await fireEvent(modalOf(screen.getByTestId('save-to-closet-sheet')), 'requestClose');
    expect(onDone).toHaveBeenCalledWith({ saved: false, count: 0, name: null, message: null });
  });

  it('stays open and says why when Core refuses', async () => {
    await open([
      list([diwali]),
      {
        request: { query: CLOSET_ADD_ITEM, variables: { closetIds: ['c1'], productId: 'p1' } },
        result: { errors: [{ message: 'refused', extensions: { code: 'closet_full', extra: {} } }] },
      },
    ]);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Save to Diwali looks' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save to 1 closet' }));
    expect(await screen.findByText('That closet is full.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('opens New closet over the sheet, and ticks the closet made there', async () => {
    await open([
      list([diwali]),
      {
        request: { query: CLOSET_CREATE, variables: { name: 'Vacation' } },
        result: { data: { closetCreate: { __typename: 'Closet', id: 'c9', name: 'Vacation' } } },
      },
      list([diwali, closet('c9', 'Vacation', 'OWNER')]),
      list([diwali, closet('c9', 'Vacation', 'OWNER')]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'New closet' }));
    expect(screen.getByRole('header', { name: 'New closet' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Use Vacation' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Create closet' }));
    await waitFor(() => expect(screen.queryByRole('header', { name: 'New closet' })).toBeNull());
    expect(await screen.findByRole('checkbox', { name: 'Save to Vacation' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Save to Vacation' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    expect(screen.getByRole('button', { name: 'Save to 1 closet' })).toBeEnabled();
  });

  it('refuses a new closet named like one already in My Closets, one only viewed too', async () => {
    await open([list([diwali, theirs])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'New closet' }));
    await fireEvent.changeText(screen.getByLabelText('Closet name'), 'priya PICKS');
    await fireEvent.press(screen.getByRole('button', { name: 'Create closet' }));
    expect(screen.getByText('You already have a closet called Priya picks.')).toBeTruthy();
  });

  it('says to make a closet first when there is none to save to', async () => {
    await open([list([theirs])]);
    expect(await screen.findByText('Make a closet to save this piece in.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New closet' })).toBeTruthy();
  });
});

describe('Save to closet while hidden', () => {
  /** Core's answer to each ask, by when it is asked: one client throughout, as when a guest signs up. */
  const answers = (result: jest.Mock): MockedResponse => ({
    request: { query: CLOSETS },
    result,
    maxUsageCount: Number.POSITIVE_INFINITY,
  });
  const refusal = { errors: [{ message: 'refused', extensions: { code: 'signup_required', extra: {} } }] };
  const closetsOf = (...closets: object[]) => ({ data: { me: { __typename: 'Me', id: 'me' }, closets } });
  /** Long enough for an ask made by the last render to be answered. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  it('asks for no closets until it opens, so the first save after sign-up loads them', async () => {
    let customer = false;
    const core = jest.fn(() => (customer ? closetsOf(diwali) : refusal));
    const mocks = [answers(core)];
    const cache = createCache();
    const ui = (product: CardProduct | null) => (
      <MockedProvider mocks={mocks} cache={cache}>
        <SaveToClosetSheet product={product} onDone={onDone} />
      </MockedProvider>
    );
    const { rerender } = await render(ui(null));
    await settle();

    customer = true;
    await rerender(ui(piece));
    expect(await screen.findByRole('checkbox', { name: 'Save to Diwali looks' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // That one ask is the open sheet's: hidden, as the guest, it made none.
    expect(core).toHaveBeenCalledTimes(1);
  });

  it('loads again when it is opened after a failed load', async () => {
    let up = false;
    const core = jest.fn(() => (up ? closetsOf(diwali) : refusal));
    const mocks = [answers(core)];
    const cache = createCache();
    const ui = (product: CardProduct | null) => (
      <MockedProvider mocks={mocks} cache={cache}>
        <SaveToClosetSheet product={product} onDone={onDone} />
      </MockedProvider>
    );
    const { rerender } = await render(ui(piece));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    await rerender(ui(null));
    up = true;
    await rerender(ui(piece));
    expect(await screen.findByRole('checkbox', { name: 'Save to Diwali looks' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  // Tested on the hook: the host Modal under Jest drops its content at once, where iOS keeps it
  // drawn until the sheet has slid away.
  it('keeps the closets it showed while it slides away, without asking again', async () => {
    const core = jest.fn(() => closetsOf(diwali));
    const mocks = [answers(core)];
    const cache = createCache();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MockedProvider mocks={mocks} cache={cache}>
        {children}
      </MockedProvider>
    );
    const { result, rerender } = await renderHook(({ open: isOpen }: { open: boolean }) => useClosets(isOpen), {
      wrapper,
      initialProps: { open: true },
    });
    await waitFor(() => expect(result.current.state.kind).toBe('ready'));
    await rerender({ open: false });
    expect(result.current.state).toMatchObject({ kind: 'ready', meId: 'me', closets: [{ id: 'c1' }] });
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'ready', meId: 'me', closets: [{ id: 'c1' }] });
    expect(core).toHaveBeenCalledTimes(1);
  });
});

/**
 * Renders `ui` in light, then in dark, each brought to the same state by `ready`, and returns both
 * trees. The dark render stays up for its own checks. Two passes rather than findUnchangedColours,
 * which takes its trees before the closets' answer comes.
 */
async function lightThenDark(ui: () => ReactElement, ready: () => Promise<unknown>) {
  const light = await renderInScheme(ui(), 'light');
  await ready();
  const lightTree = light.toJSON() as HostTree;
  await light.unmount();
  const dark = await renderInScheme(ui(), 'dark');
  await ready();
  return { lightTree, darkTree: dark.toJSON() as HostTree };
}

describe('Save to closet in dark (S-17)', () => {
  const ui = () => (
    <MockedProvider mocks={[list([diwali, office])]} cache={createCache()}>
      <SaveToClosetSheet product={piece} onDone={onDone} />
    </MockedProvider>
  );
  /** Diwali looks ticked; Office wear holds the piece already. */
  const ready = async () => {
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Save to Diwali looks' }));
  };
  const ALL = { includeHiddenElements: true };

  it('keeps the mosaic white in light', async () => {
    await renderInScheme(ui(), 'light');
    await ready();
    expect(screen.getByTestId('save-to-closet-mosaic-c1')).toHaveStyle({ backgroundColor: lightColors.background });
  });

  it('draws the sheet on card, the mosaic on ink, and amber ticks and Save', async () => {
    const { lightTree, darkTree } = await lightThenDark(ui, ready);
    expect(screen.getByTestId('save-to-closet-sheet')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(styleOf(screen.getByRole('header', { name: 'Save to closet' })).color).toBe('#FFFCE3');
    expect(styleOf(screen.getByText('Denim Boyfriend Shorts · ₹999')).color).toBe('#D9CFC2');
    expect(styleOf(screen.getByText('Diwali looks')).color).toBe('#FFFCE3');
    expect(styleOf(screen.getByText('0 items')).color).toBe('#B5AA9C');
    // The faces sit on the sheet: ringed in its colour.
    const face = screen.getAllByText('P', ALL)[0]?.parent;
    expect(face).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#1A1512' });
    expect(styleOf(screen.getAllByText('P', ALL)[0]!).color).toBe('#17120E');
    expect(screen.getByTestId('save-to-closet-mosaic-c1')).toHaveStyle({ backgroundColor: '#0E0B09' });
    expect(screen.getByTestId('save-to-closet-box-c1')).toHaveStyle({
      backgroundColor: '#FAB62A',
      borderColor: '#FAB62A',
    });
    expect(screen.getByTestId('save-to-closet-box-c1').children).toHaveLength(1);
    const divider = screen.container.queryAll((node) => node.type === 'View' && styleOf(node).height === 1);
    expect(divider.map((line) => styleOf(line).backgroundColor)).toEqual(['#2E2622']);
    const save = screen.getByRole('button', { name: 'Save to 1 closet' });
    expect(save).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(styleOf(within(save).getByText('Save to 1 closet')).color).toBe('#17120E');

    expect(findLightOnlyColours(darkTree)).toEqual([]);
    expect(diffColours(lightTree, darkTree)).toEqual([]);
  });

  it('draws an unticked box on card with a dark border', async () => {
    await renderInScheme(ui(), 'dark');
    await screen.findByRole('checkbox', { name: 'Save to Diwali looks' });
    expect(screen.getByTestId('save-to-closet-box-c1')).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
  });
});
