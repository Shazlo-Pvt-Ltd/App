import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, Text } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { LIKED_CARD } from '../api/likedCard';
import { LikedCardScreen } from '../screens/LikedCardScreen';

let mockSession: { status: string } = { status: 'customer' };
jest.mock('../../../session/SessionProvider', () => ({ useSessionState: () => mockSession }));

beforeAll(() => {
  initI18n();
});

const handlers = {
  onBack: jest.fn(),
  onJoin: jest.fn(),
  onAddToBag: jest.fn((_variantId: string) => Promise.resolve({ ok: true, message: 'Added to your bag' })),
  renderDetails: jest.fn((id: string) => <Text>Sections of {id}</Text>),
  onSaveToCloset: jest.fn((_product: object) =>
    Promise.resolve<{ saved: boolean; message: string | null }>({ saved: true, message: 'Saved to Diwali looks' }),
  ),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSession = { status: 'customer' };
});

function product(overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Product',
    id: 'a',
    title: 'Denim Shorts',
    brandName: 'MNS',
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Store' },
    images: [{ __typename: 'ProductImage', url: 'https://img.example/a.jpg', position: 0 }],
    variants: [
      { __typename: 'Variant', id: 'a-s', size: 'S', pricePaise: 99_900, mrpPaise: 149_900, inStock: true },
      { __typename: 'Variant', id: 'a-m', size: 'M', pricePaise: 99_900, mrpPaise: 149_900, inStock: true },
    ],
    minPricePaise: 99_900,
    buyable: true,
    externalUrl: null,
    shareUrl: 'https://www.shazlo.store/p/denim-shorts--a',
    ...overrides,
  };
}

const request = { query: LIKED_CARD, variables: { id: 'a' } };
const answer = (value: ReturnType<typeof product> | null): MockedResponse => ({
  request,
  result: { data: { product: value } },
});

const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks}>
      <LikedCardScreen productId="a" {...handlers} />
    </MockedProvider>,
  );
const addToBag = () => screen.getByRole('button', { name: 'Add to bag' });

describe('a liked piece on its card', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(answer(product()))]);
    expect(screen.getByTestId('liked-card-loading')).toBeTruthy();
  });

  it('shows the card from Core under the way back to Liked Stuff', async () => {
    await open([answer(product())]);
    expect(await screen.findByText('Denim Shorts')).toBeTruthy();
    expect(screen.getByText('₹999')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to Liked Stuff' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('offers Share with the link Core gave', async () => {
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Share' }));
    expect(screen.getByText('shazlo.store/p/denim-shorts--a')).toBeTruthy();
  });

  it('asks for a size before adding, then adds the size picked and says so', async () => {
    await open([answer(product())]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(addToBag());
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Select M' }));
    await fireEvent.press(addToBag());
    expect(handlers.onAddToBag).toHaveBeenCalledWith('a-m');
    expect(await screen.findByText('Added to your bag')).toBeTruthy();
  });

  it('does not add a size that was picked and then unpicked, even when it is the only size', async () => {
    await open([answer(product({ variants: [product().variants[0]] }))]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'S, selected' }));
    await fireEvent.press(addToBag());
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first.')).toBeTruthy();
  });

  it('cannot add twice while the bag is still answering', async () => {
    let finish: (result: { ok: boolean; message: string }) => void = () => undefined;
    handlers.onAddToBag.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await open([answer(product({ variants: [product().variants[0]] }))]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    await fireEvent.press(addToBag());
    await fireEvent.press(screen.getByRole('button', { busy: true }));
    expect(handlers.onAddToBag).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: false, message: 'That size just sold out.' }));
    expect(screen.getByText('That size just sold out.')).toBeTruthy();
  });

  it('saves the piece to a closet and says where', async () => {
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to closet' }));
    expect(handlers.onSaveToCloset).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(await screen.findByText('Saved to Diwali looks')).toBeTruthy();
  });

  it('opens Create an account when a guest saves to a closet', async () => {
    mockSession = { status: 'guest' };
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to closet' }));
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onSaveToCloset).not.toHaveBeenCalled();
  });

  it('opens Create an account for a guest, and adds nothing', async () => {
    mockSession = { status: 'guest' };
    await open([answer(product())]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(screen.getByRole('button', { name: 'Select M' }));
    await fireEvent.press(addToBag());
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
  });

  it("offers the label's own site for a piece sold there", async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    mockSession = { status: 'guest' };
    await open([answer(product({ buyable: false, externalUrl: 'https://label.example/a' }))]);
    await fireEvent.press(await screen.findByRole('button', { name: "Buy on the label's site" }));
    expect(openURL).toHaveBeenCalledWith('https://label.example/a');
    expect(handlers.onJoin).not.toHaveBeenCalled();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
  });

  it('says so when every size is sold out', async () => {
    const soldOut = product().variants.map((variant) => ({ ...variant, inStock: false }));
    await open([answer(product({ variants: soldOut }))]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(addToBag());
    expect(screen.getByText('This piece is sold out.')).toBeTruthy();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
  });

  it('turns over to its details and back', async () => {
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Flip card for details' }));
    expect(screen.getByText('Sections of a')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Flip back to photo' }));
    expect(screen.queryByText('Sections of a')).toBeNull();
  });

  it('says when the piece is gone, and offers to try again when it cannot load', async () => {
    const gone = await open([answer(null)]);
    expect(await screen.findByText('This piece is no longer available.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await gone.unmount();
    await open([{ request, error: new Error('down') }, answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Denim Shorts')).toBeTruthy();
  });
});
