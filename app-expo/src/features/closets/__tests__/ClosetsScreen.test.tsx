import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { CLOSET_CREATE, CLOSETS, CLOSETS_MAX } from '../api/closets';
import { ClosetsScreen } from '../screens/ClosetsScreen';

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

async function open(mocks: MockedResponse[]) {
  const cache = createCache();
  const tree = (visit: number) => (
    <MockedProvider mocks={mocks} cache={cache}>
      <ClosetsScreen visit={visit} {...handlers} />
    </MockedProvider>
  );
  const view = await render(tree(1));
  return { comeBack: () => view.rerender(tree(2)) };
}

async function openSheet() {
  await fireEvent.press(await screen.findByRole('button', { name: 'New closet' }));
}

beforeEach(() => jest.clearAllMocks());

describe('My Closets', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(list([diwali, office]))]);
    expect(screen.getByTestId('closets-loading')).toBeTruthy();
  });

  it('lists each closet as designed: cover, name, and who is in it or that it is only yours', async () => {
    await open([list([diwali, office])]);
    expect(await screen.findByText('Diwali looks')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'My Closets' })).toBeTruthy();
    expect(screen.getByText('2 closets')).toBeTruthy();
    expect(screen.getByText('8 items · Shared')).toBeTruthy();
    expect(screen.getByText('R')).toBeTruthy();
    expect(screen.getByText('P')).toBeTruthy();
    expect(screen.getByText('N')).toBeTruthy();
    expect(screen.getByText('1 item · Only you')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Office wear' }));
    expect(handlers.onOpen).toHaveBeenCalledWith('c2');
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
