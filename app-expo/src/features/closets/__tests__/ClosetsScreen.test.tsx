import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Dimensions } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { masonryColumnWidth } from '../../../ui';
import { CLOSET_CREATE, CLOSETS, CLOSETS_MAX } from '../api/closets';
import { NewClosetSheet } from '../components/NewClosetSheet';
import { coverLayout } from '../domain/closetCard';
import { ClosetsScreen } from '../screens/ClosetsScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import {
  diffColours,
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';

beforeAll(() => {
  initI18n();
});

const member = (id: string, firstName: string, role = 'EDITOR') => ({
  __typename: 'ClosetMember',
  id,
  firstName,
  role,
});
const product = (id: string) => ({
  __typename: 'Product',
  id,
  images: [{ __typename: 'ProductImage', url: `https://img.example/${id}.jpg`, position: 0 }],
});

function closet(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Closet',
    id,
    name,
    itemCount: 0,
    members: [member('m-me', 'Riya', 'OWNER')],
    items: [],
    ...overrides,
  };
}

const diwali = closet('c1', 'Diwali looks', {
  itemCount: 8,
  members: [member('m-me', 'Riya', 'OWNER'), member('m2', 'Priya'), member('m3', 'Neha')],
  items: [product('p1'), product('p2')],
});
const office = closet('c2', 'Office wear', { itemCount: 1 });

const list = (closets: object[]): MockedResponse => ({
  request: { query: CLOSETS },
  result: { data: { me: { __typename: 'Me', id: 'm-me' }, closets } },
});

const handlers = { onOpen: jest.fn() };

async function open(mocks: MockedResponse[] | HeldAnswers) {
  const cache = createCache();
  const tree = (visit: number) => (
    <MockedProvider {...answersFrom(mocks)} cache={cache}>
      <ClosetsScreen visit={visit} {...handlers} />
    </MockedProvider>
  );
  const view = await render(tree(1));
  return { comeBack: () => view.rerender(tree(2)) };
}

async function openSheet() {
  await fireEvent.press(await screen.findByRole('button', { name: 'New closet' }));
}

/** FlashList marks itself loaded a frame after its first layout. Lets that frame pass inside act. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

beforeEach(() => jest.clearAllMocks());

describe('My Closets', () => {
  it('lists each closet as designed: cover, name, and who is in it or that it is only yours', async () => {
    const answers = heldAnswers([list([diwali, office])]);
    await open(answers);
    expect(screen.getByTestId('closets-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('Diwali looks')).toBeTruthy();
    await settle();
    expect(screen.getByRole('header', { name: 'My Closets' })).toBeTruthy();
    expect(screen.getByText('2 closets')).toBeTruthy();
    expect(screen.getByText('8 items · Shared')).toBeTruthy();
    // One initial per face: Core gives first names only. The faces are hidden from screen readers.
    for (const letter of ['R', 'P', 'N'])
      expect(screen.getByText(letter, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('1 item · Only you')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Office wear' }));
    expect(handlers.onOpen).toHaveBeenCalledWith('c2');
  });

  it('staggers the covers in two columns (change 10), by their place in the list', async () => {
    const weekend = closet('c4', 'Weekend', { itemCount: 2, items: [product('p3')] });
    const wedding = closet('c3', 'Wedding guest', { itemCount: 12, members: diwali.members });
    await open([list([diwali, office, wedding, weekend])]);
    await screen.findByText('Weekend');
    await settle();
    expect(screen.getByTestId('closets-list')).toBeTruthy();
    const column = masonryColumnWidth(Dimensions.get('window').width);
    ['c1', 'c2', 'c3', 'c4'].forEach((id, index) => {
      expect(screen.getByTestId(`closet-cover-${id}`)).toHaveStyle({ height: coverLayout(index, column).height });
    });
    // Weekend has one piece: its other three tiles are grey, each with an image icon.
    expect(within(screen.getByTestId('closet-cover-c4')).getAllByTestId('closet-cover-blank')).toHaveLength(3);
    expect(within(screen.getByTestId('closet-cover-c1')).getAllByTestId('closet-cover-blank')).toHaveLength(2);
    expect(screen.getByText('2 items · Only you')).toBeTruthy();
    expect(screen.getByText('12 items · Shared')).toBeTruthy();
  });

  it("keys each cover photo to its address, so a recycled cover never shows another closet's photos", async () => {
    await open([list([diwali, office])]);
    await screen.findByText('Diwali looks');
    await settle();
    const photos = screen.container.queryAll(
      (node) => Array.isArray(node.props.source) && typeof node.props.source[0]?.uri === 'string',
    );
    expect(Object.fromEntries(photos.map((node) => [node.props.source[0].uri, node.props.recyclingKey]))).toEqual({
      'https://img.example/p1.jpg': 'https://img.example/p1.jpg',
      'https://img.example/p2.jpg': 'https://img.example/p2.jpg',
    });
  });

  it('makes a closet from the sheet and opens it', async () => {
    await open([
      list([office]),
      {
        request: { query: CLOSET_CREATE, variables: { name: 'Diwali looks' } },
        result: { data: { closetCreate: { __typename: 'Closet', id: 'c9', name: 'Diwali looks' } } },
      },
      list([closet('c9', 'Diwali looks'), office]),
    ]);
    await openSheet();
    expect(screen.getByText('You can invite friends after you create it.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Closet name'), '  Diwali looks ');
    await fireEvent.press(screen.getByRole('button', { name: 'Create closet' }));
    await waitFor(() => expect(handlers.onOpen).toHaveBeenCalledWith('c9'));
  });

  it('opens the New closet sheet, and closes it again', async () => {
    await open([list([office])]);
    await openSheet();
    expect(screen.getByRole('header', { name: 'New closet' })).toBeTruthy();
    expect(screen.getByText('You can invite friends after you create it.')).toBeTruthy();
    for (const name of ['Wedding guest', 'Office wear', 'Vacation']) {
      expect(screen.getByRole('button', { name: `Use ${name}` })).toBeTruthy();
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('header', { name: 'New closet' })).toBeNull();
    await openSheet();
    await fireEvent.press(screen.getByTestId('new-closet-sheet-scrim', { includeHiddenElements: true }));
    expect(screen.queryByRole('header', { name: 'New closet' })).toBeNull();
  });

  it('fills the name from a suggestion', async () => {
    await open([list([office])]);
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Use Vacation' }));
    expect(screen.getByLabelText('Closet name').props.value).toBe('Vacation');
  });

  it('asks for a name before sending anything', async () => {
    const created = jest.fn(() => ({ data: { closetCreate: { __typename: 'Closet', id: 'c9', name: 'x' } } }));
    await open([list([office]), { request: { query: CLOSET_CREATE, variables: { name: '' } }, result: created }]);
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Create closet' }));
    expect(screen.getByText('Give it a name.')).toBeTruthy();
    expect(created).not.toHaveBeenCalled();
  });

  it('refuses a name already in My Closets before sending anything', async () => {
    const created = jest.fn(() => ({ data: { closetCreate: { __typename: 'Closet', id: 'c9', name: 'x' } } }));
    await open([
      list([office]),
      { request: { query: CLOSET_CREATE, variables: { name: 'office wear' } }, result: created },
    ]);
    await openSheet();
    await fireEvent.changeText(screen.getByLabelText('Closet name'), ' office wear ');
    await fireEvent.press(screen.getByRole('button', { name: 'Create closet' }));
    expect(screen.getByText('You already have a closet called Office wear.')).toBeTruthy();
    expect(created).not.toHaveBeenCalled();
  });

  it("says when Core's closet limit is reached", async () => {
    await open([
      list([office]),
      {
        request: { query: CLOSET_CREATE, variables: { name: 'More' } },
        result: { errors: [{ message: 'refused', extensions: { code: 'closet_limit', extra: { max: 50 } } }] },
      },
    ]);
    await openSheet();
    await fireEvent.changeText(screen.getByLabelText('Closet name'), 'More');
    await fireEvent.press(screen.getByRole('button', { name: 'Create closet' }));
    expect(await screen.findByText('You can have up to 50 closets.')).toBeTruthy();
    expect(handlers.onOpen).not.toHaveBeenCalled();
  });

  it('does not claim either way when the answer is lost, and asks for the list again', async () => {
    const again = jest.fn(() => ({
      data: { me: { __typename: 'Me', id: 'm-me' }, closets: [closet('c9', 'More'), office] },
    }));
    await open([
      list([office]),
      { request: { query: CLOSET_CREATE, variables: { name: 'More' } }, error: new Error('Network request failed') },
      { request: { query: CLOSETS }, result: again },
    ]);
    await openSheet();
    await fireEvent.changeText(screen.getByLabelText('Closet name'), 'More');
    await fireEvent.press(screen.getByRole('button', { name: 'Create closet' }));
    expect(
      await screen.findByText('Could not tell if it was created. Check My Closets before trying again.'),
    ).toBeTruthy();
    await waitFor(() => expect(again).toHaveBeenCalled());
    expect(handlers.onOpen).not.toHaveBeenCalled();
  });

  it('offers no New closet once 50 are made, and says why', async () => {
    await open([list(Array.from({ length: CLOSETS_MAX }, (_, index) => closet(`c${index}`, `Closet ${index}`)))]);
    await screen.findByText('Closet 0');
    await settle();
    expect(screen.getByText('50 closets')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New closet' })).toBeNull();
    expect(screen.getByText('You can have up to 50 closets.')).toBeTruthy();
  });

  it('asks Core again when the tab comes back into view', async () => {
    const { comeBack } = await open([list([office]), list([diwali, office])]);
    await screen.findByText('Office wear');
    await comeBack();
    expect(await screen.findByText('Diwali looks')).toBeTruthy();
  });

  it('says when there are no closets yet, and when it is offline', async () => {
    await open([list([])]);
    expect(await screen.findByText('No closets yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New closet' })).toBeTruthy();
  });

  it('says when it is offline, and tries again', async () => {
    await open([{ request: { query: CLOSETS }, error: new Error('Network request failed') }, list([office])]);
    expect(await screen.findByText('You are offline. Your closets show when you are back online.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Office wear')).toBeTruthy();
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

/** The circle of the face with this initial. */
const face = (letter: string) => screen.getAllByText(letter, { includeHiddenElements: true })[0]?.parent;

describe('My Closets in dark (S-22)', () => {
  const ui = () => (
    <MockedProvider mocks={[list([diwali, office])]} cache={createCache()}>
      <ClosetsScreen visit={1} {...handlers} />
    </MockedProvider>
  );
  const ready = async () => {
    await screen.findByText('Diwali looks');
    await settle();
  };

  it('rings the faces in the screen colour, white in light', async () => {
    await renderInScheme(ui(), 'light');
    await ready();
    expect(face('P')).toHaveStyle({ borderColor: lightColors.background, backgroundColor: lightColors.avatar });
    expect(screen.getByTestId('closet-cover-c1')).toHaveStyle({ backgroundColor: lightColors.background });
  });

  it('draws the screen on ink, with paper text and amber faces ringed in ink', async () => {
    const { lightTree, darkTree } = await lightThenDark(ui, ready);
    const header = screen.getByRole('header', { name: 'My Closets' });
    expect(styleOf(header).color).toBe('#FFFCE3');
    expect(styleOf(screen.getByText('Diwali looks')).color).toBe('#FFFCE3');
    expect(styleOf(screen.getByText('2 closets')).color).toBe('#B5AA9C');
    expect(styleOf(screen.getByText('8 items · Shared')).color).toBe('#B5AA9C');
    const newCloset = screen.getByRole('button', { name: 'New closet' });
    expect(newCloset).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(styleOf(within(newCloset).getByText('New closet')).color).toBe('#FFFCE3');
    expect(screen.getByTestId('closet-cover-c1')).toHaveStyle({ backgroundColor: '#0E0B09' });
    expect(face('P')).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#0E0B09' });
    expect(styleOf(screen.getAllByText('P', { includeHiddenElements: true })[0]!).color).toBe('#17120E');
    // The screen's root, under everything.
    expect(styleOf(darkTree as HostNode).backgroundColor).toBe('#0E0B09');

    expect(findLightOnlyColours(darkTree)).toEqual([]);
    expect(diffColours(lightTree, darkTree)).toEqual([]);
  });
});

describe('New closet in dark (S-23)', () => {
  const ui = (
    <MockedProvider mocks={[]} cache={createCache()}>
      <NewClosetSheet visible onClose={jest.fn()} onCreated={jest.fn()} onUnsure={jest.fn()} takenNames={[]} />
    </MockedProvider>
  );

  it('draws the sheet, the field and the chips on card, with amber Create and paper Cancel', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(styleOf(screen.getByTestId('new-closet-sheet-scrim', { includeHiddenElements: true })).backgroundColor).toBe(
      'rgba(0, 0, 0, 0.6)',
    );
    const sheet = screen.getByTestId('new-closet-sheet');
    expect(sheet).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(sheet.children[0]).toHaveStyle({ backgroundColor: '#4A3F37' });
    expect(styleOf(screen.getByRole('header', { name: 'New closet' })).color).toBe('#FFFCE3');
    expect(screen.getByLabelText('Closet name')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(styleOf(screen.getByText('You can invite friends after you create it.')).color).toBe('#B5AA9C');
    const chip = screen.getByRole('button', { name: 'Use Vacation' });
    expect(chip).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(styleOf(within(chip).getByText('Vacation')).color).toBe('#FFFCE3');
    const create = screen.getByRole('button', { name: 'Create closet' });
    expect(create).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(styleOf(within(create).getByText('Create closet')).color).toBe('#17120E');
    expect(styleOf(screen.getByText('Cancel')).color).toBe('#FFFCE3');

    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
