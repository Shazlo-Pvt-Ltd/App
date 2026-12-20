import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Text, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { CLOSET, CLOSET_ADD_TO_CART, CLOSET_LEAVE, CLOSET_REMOVE_ITEM } from '../api/closet';
import { CLOSETS } from '../api/closets';
import { ClosetDetailScreen } from '../screens/ClosetDetailScreen';
import { ClosetPieceScreen } from '../screens/ClosetPieceScreen';

beforeAll(() => {
  initI18n();
});

const member = (id: string, firstName: string, role: string) => ({ __typename: 'ClosetMember', id, firstName, role });
const variant = (id: string, size: string | null, inStock = true) => ({
  __typename: 'Variant',
  id,
  size,
  pricePaise: 99_900,
  mrpPaise: 149_900,
  inStock,
});

function product(id: string, title: string, variants: object[], overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Product',
    id,
    title,
    brandName: 'Kalki Studio',
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Kalki Studio' },
    images: [{ __typename: 'ProductImage', url: `https://img.example/${id}.jpg`, position: 0 }],
    variants,
    minPricePaise: 99_900,
    buyable: true,
    externalUrl: null,
    shareUrl: `https://www.shazlo.store/p/${id}`,
    ...overrides,
  };
}

const entry = (piece: object, addedBy: { id: string; firstName: string } | null) => ({
  __typename: 'ClosetEntry',
  addedAt: '2026-12-17T10:00:00Z',
  addedBy: addedBy && { __typename: 'ClosetPerson', ...addedBy },
  product: piece,
});

const shorts = product('p1', 'Denim Boyfriend Shorts', [variant('p1-one', null)]);
const kurta = product('p2', 'Ajrakh Block-Print Kurta', [variant('p2-s', 'S'), variant('p2-m', 'M')]);
const dupatta = product('p3', 'Bandhani Silk Dupatta', [variant('p3-one', null, false)]);
const scraped = product('p4', 'Chanderi Anarkali', [variant('p4-one', null)], {
  buyable: false,
  externalUrl: 'https://label.example/anarkali',
});

const owner = member('me', 'Riya', 'OWNER');
const priya = member('u2', 'Priya', 'EDITOR');
const neha = member('u3', 'Neha', 'EDITOR');

function closet(overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Closet',
    id: 'c1',
    name: 'Diwali looks',
    itemCount: 4,
    members: [owner, priya, neha],
    entries: [
      entry(shorts, { id: 'me', firstName: 'Riya' }),
      entry(kurta, { id: 'u2', firstName: 'Priya' }),
      entry(dupatta, null),
      entry(scraped, { id: 'u3', firstName: 'Neha' }),
    ],
    ...overrides,
  };
}

const answer = (value: object | null, meId = 'me'): MockedResponse => ({
  request: { query: CLOSET, variables: { id: 'c1' } },
  result: { data: { me: { __typename: 'Me', id: meId }, closet: value } },
});
const closetsList: MockedResponse = {
  request: { query: CLOSETS },
  result: { data: { me: { __typename: 'Me', id: 'me' }, closets: [] } },
};

const handlers = { onBack: jest.fn(), onOpenPiece: jest.fn(), onShare: jest.fn(), onLeft: jest.fn() };
const addVariant = jest.fn(async (_variantId: string) => ({ ok: true, message: 'Added to your bag' }));

const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <ClosetDetailScreen closetId="c1" {...handlers} addVariant={addVariant} />
    </MockedProvider>,
  );

function answerAlert(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  buttons.find((button) => button.text === text)?.onPress?.();
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

describe('Closet detail', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(answer(closet()))]);
    expect(screen.getByTestId('closet-loading')).toBeTruthy();
  });

  it('shows who is in it and each piece as designed, with who added it', async () => {
    await open([answer(closet())]);
    expect(await screen.findByText('You, Priya and Neha')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toBeTruthy();
    expect(screen.getByText('Invite')).toBeTruthy();
    expect(screen.getByText('4 items')).toBeTruthy();
    expect(screen.getByText('Denim Boyfriend Shorts')).toBeTruthy();
    expect(screen.getAllByText('₹999').length).toBeGreaterThan(0);
    expect(screen.getAllByText('33% off').length).toBeGreaterThan(0);
    expect(screen.getByText('Added by you')).toBeTruthy();
    expect(screen.getByText('Added by Priya')).toBeTruthy();
    expect(screen.getByText('Added by someone who left')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Open Ajrakh Block-Print Kurta card' }));
    expect(handlers.onOpenPiece).toHaveBeenCalledWith('p2');
    await fireEvent.press(screen.getByRole('button', { name: 'You, Priya and Neha. Share this closet' }));
    expect(handlers.onShare).toHaveBeenCalled();
  });

  it('offers no choosing of a piece that is sold out, or sold on the label site', async () => {
    await open([answer(closet())]);
    await screen.findByText('Bandhani Silk Dupatta');
    expect(screen.getByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Select Bandhani Silk Dupatta' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Select Chanderi Anarkali' })).toBeNull();
  });

  it('adds a chosen one-size piece through the closet, and says so', async () => {
    await open([
      answer(closet()),
      {
        request: { query: CLOSET_ADD_TO_CART, variables: { closetId: 'c1', productIds: ['p1'] } },
        result: { data: { closetAddToCart: { __typename: 'Cart', subtotalPaise: 99_900 } } },
      },
    ]);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' }));
    expect(screen.getByText('4 items · 1 selected')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' }));
    expect(await screen.findByText('Added 1 to your bag')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add \d to bag/ })).toBeNull();
    expect(addVariant).not.toHaveBeenCalled();
  });

  it('asks a size for pieces that have several before adding them all', async () => {
    await open([
      answer(closet()),
      {
        request: { query: CLOSET_ADD_TO_CART, variables: { closetId: 'c1', productIds: ['p1'] } },
        result: { data: { closetAddToCart: { __typename: 'Cart', subtotalPaise: 99_900 } } },
      },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    expect(screen.getByText('4 items · 2 selected')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag · ₹1,998' }));

    expect(screen.getByRole('header', { name: 'Pick sizes' })).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Add 2 to bag' });
    expect(add).toBeDisabled();
    await fireEvent.press(screen.getByRole('radio', { name: 'Select M' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag' }));

    expect(await screen.findByText('Added 2 to your bag')).toBeTruthy();
    expect(addVariant).toHaveBeenCalledWith('p2-m');
  });

  it('says which could not be added when only some went in', async () => {
    addVariant.mockResolvedValueOnce({ ok: false, message: 'That size just sold out.' });
    await open([
      answer(closet()),
      {
        request: { query: CLOSET_ADD_TO_CART, variables: { closetId: 'c1', productIds: ['p1'] } },
        result: { data: { closetAddToCart: { __typename: 'Cart', subtotalPaise: 99_900 } } },
      },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag · ₹1,998' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag' }));
    expect(await screen.findByText('Added 1 to your bag. 1 could not be added: That size just sold out.')).toBeTruthy();
  });

  it('takes a piece out at once, and puts it back with the reason if Core refuses', async () => {
    await open([
      answer(closet()),
      {
        request: { query: CLOSET_REMOVE_ITEM, variables: { closetId: 'c1', productId: 'p1' } },
        result: { errors: [{ message: 'refused', extensions: { code: 'closet_read_only', extra: {} } }] },
        // Long enough to see the piece gone before Core's refusal brings it back.
        delay: 200,
      },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Denim Boyfriend Shorts from closet' }));
    expect(screen.queryByText('Denim Boyfriend Shorts')).toBeNull();
    expect(await screen.findByText('Only editors can change this closet.')).toBeTruthy();
    expect(screen.getByText('Denim Boyfriend Shorts')).toBeTruthy();
  });

  it('removes a piece for good when Core agrees', async () => {
    await open([
      answer(closet()),
      {
        request: { query: CLOSET_REMOVE_ITEM, variables: { closetId: 'c1', productId: 'p1' } },
        result: { data: { closetRemoveItem: { __typename: 'Closet', id: 'c1', itemCount: 3 } } },
      },
      answer(closet({ itemCount: 3, entries: closet().entries.slice(1) })),
      closetsList,
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Denim Boyfriend Shorts from closet' }));
    await waitFor(() => expect(screen.getByText('3 items')).toBeTruthy());
    expect(screen.queryByText('Denim Boyfriend Shorts')).toBeNull();
  });

  it('lets a viewer look and add to their own bag, but not remove, invite or see the closet changed', async () => {
    await open([answer(closet({ members: [owner, priya, member('v', 'Neha', 'VIEWER')] }), 'v')]);
    expect(await screen.findByText('You can look, and add pieces to your own bag.')).toBeTruthy();
    expect(screen.queryByText('Invite')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove .* from closet$/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' })).toBeTruthy();
  });

  it('leaves the closet after asking, and says when that deletes it', async () => {
    await open([
      answer(closet({ members: [owner] })),
      { request: { query: CLOSET_LEAVE, variables: { closetId: 'c1' } }, result: { data: { closetLeave: true } } },
      closetsList,
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'More options' }));
    answerAlert('Leave closet');
    expect(Alert.alert).toHaveBeenLastCalledWith(
      'Leave and delete this closet?',
      'You are the last one in it, so it is deleted with its pieces.',
      expect.any(Array),
    );
    answerAlert('Leave closet');
    await waitFor(() => expect(handlers.onLeft).toHaveBeenCalled());
  });

  it('says so when the closet is gone, or empty', async () => {
    await open([answer(null)]);
    expect(
      await screen.findByText('This closet is not available. It may have been deleted, or you left it.'),
    ).toBeTruthy();
  });

  it('says what to do when the closet is empty', async () => {
    await open([answer(closet({ itemCount: 0, entries: [] }))]);
    expect(await screen.findByText('Nothing here yet')).toBeTruthy();
    expect(screen.getByText('Swipe down on a piece in Discover to save it here.')).toBeTruthy();
  });
});

describe('A closet piece', () => {
  const openPiece = (mocks: MockedResponse[], productId = 'p2') =>
    render(
      <MockedProvider mocks={mocks} cache={createCache()}>
        <ClosetPieceScreen
          closetId="c1"
          productId={productId}
          onBack={handlers.onBack}
          addVariant={addVariant}
          renderDetails={(id) => <Text>Sections of {id}</Text>}
        />
      </MockedProvider>,
    );

  it('asks a size, then adds the one picked', async () => {
    await openPiece([answer(closet())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to bag' }));
    expect(await screen.findByText('Pick a size first.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add to bag' }));
    await waitFor(() => expect(addVariant).toHaveBeenCalledWith('p2-s'));
    expect(screen.queryByText(/swipe up/)).toBeNull();
  });

  it('takes the piece out of the closet and goes back', async () => {
    await openPiece([
      answer(closet()),
      {
        request: { query: CLOSET_REMOVE_ITEM, variables: { closetId: 'c1', productId: 'p2' } },
        result: { data: { closetRemoveItem: { __typename: 'Closet', id: 'c1', itemCount: 3 } } },
      },
      answer(closet()),
      closetsList,
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(handlers.onBack).toHaveBeenCalled());
  });

  it('offers no Remove to a viewer', async () => {
    await openPiece([answer(closet({ members: [owner, member('v', 'Neha', 'VIEWER')] }), 'v')]);
    expect(await screen.findByRole('button', { name: 'Add to bag' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});
