import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import type { CardProduct } from '../../../ui';
import { CLOSET_ADD_ITEM, CLOSETS } from '../api/closets';
import { SaveToClosetSheet } from '../components/SaveToClosetSheet';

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

beforeEach(() => jest.clearAllMocks());

describe('Save to closet', () => {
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
