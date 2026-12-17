import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { ADDRESSES } from '../api/addresses';
import { AddressPickScreen } from '../screens/AddressPickScreen';

beforeAll(() => {
  initI18n();
});

function address(id: string, overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Address',
    id,
    recipientName: 'Riya Shah',
    phone: '+919876543210',
    line1: `${id} Satellite Road`,
    line2: null,
    landmark: null,
    city: 'Ahmedabad',
    state: 'Gujarat',
    pincode: '380015',
    isDefault: false,
    label: 'OTHER',
    ...overrides,
  };
}

const handlers = { onPick: jest.fn(), onBack: jest.fn(), onAdd: jest.fn() };
const open = (addresses: object[], selectedId: string | null = '12') =>
  render(
    <MockedProvider
      mocks={[{ request: { query: ADDRESSES }, result: { data: { addresses } } } as MockedResponse]}
      cache={createCache()}
    >
      <AddressPickScreen selectedId={selectedId} {...handlers} />
    </MockedProvider>,
  );

beforeEach(() => jest.clearAllMocks());

describe('Delivery address', () => {
  it('lists the saved addresses with the one on review chosen, and delivers to the one tapped', async () => {
    await open([address('12', { isDefault: true, label: 'HOME' }), address('4', { recipientName: 'Riya at work' })]);
    const chosen = await screen.findByRole('radio', { name: 'Deliver to Riya Shah, 12 Satellite Road' });
    expect(chosen.props.accessibilityState).toMatchObject({ checked: true });
    const other = screen.getByRole('radio', { name: 'Deliver to Riya at work, 4 Satellite Road' });
    expect(other.props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByText('Default')).toBeTruthy();
    expect(screen.getAllByText('+91 98765 43210')).toHaveLength(2);

    await fireEvent.press(other);
    expect(handlers.onPick).toHaveBeenCalledWith('4');
  });

  it('adds a new address, and goes back to the review', async () => {
    await open([address('12')]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a new address' }));
    expect(handlers.onAdd).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to review' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('offers no new address once the 10 allowed are saved', async () => {
    await open(Array.from({ length: 10 }, (_, index) => address(String(index))));
    await screen.findByRole('radio', { name: 'Deliver to Riya Shah, 0 Satellite Road' });
    expect(screen.queryByRole('button', { name: 'Add a new address' })).toBeNull();
  });
});
