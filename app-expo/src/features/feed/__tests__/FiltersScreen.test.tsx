import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { FEED_FILTER_OPTIONS, FILTER_STORES } from '../api/filterOptions';
import type { FilterTab } from '../domain/filterEditing';
import { NO_FILTERS, type FeedFilters, type StorePick } from '../domain/filters';
import { FiltersScreen } from '../screens/FiltersScreen';

beforeAll(() => {
  initI18n();
});

const options = (overrides: object = {}): MockedResponse => ({
  request: { query: FEED_FILTER_OPTIONS, variables: { gender: 'WOMEN' } },
  result: {
    data: {
      feedFilterOptions: {
        __typename: 'FilterOptions',
        priceRange: { __typename: 'PriceRange', minPaise: 59_900, maxPaise: 499_900 },
        categories: [
          { __typename: 'CategoryOption', slug: 'kurtas', name: 'Kurtas' },
          { __typename: 'CategoryOption', slug: 'dresses', name: 'Dresses' },
          { __typename: 'CategoryOption', slug: 'jackets', name: 'Jackets' },
        ],
        colors: ['BLACK', 'BLUE', 'GREEN'],
        materials: [
          { __typename: 'MaterialOption', name: 'cotton' },
          { __typename: 'MaterialOption', name: 'linen' },
        ],
        cities: ['Ahmedabad', 'Mumbai'],
        ...overrides,
      },
    },
  },
  maxUsageCount: 5,
});

const card = (kind: 'LOCAL' | 'LABEL', name: string, extra: object) => ({
  __typename: 'StoreCard',
  kind,
  vendorId: null,
  brand: null,
  name,
  city: null,
  ...extra,
});
const fasino = card('LOCAL', 'Fasino', { vendorId: 'v-1', city: 'Ahmedabad' });
const bulbul = card('LOCAL', 'Bulbul Fashions', { vendorId: 'v-2', city: 'Mumbai' });
const zara = card('LABEL', 'Zara', { brand: 'Zara' });

const stores = (search: string, list: object[]): MockedResponse => ({
  request: { query: FILTER_STORES, variables: { gender: 'WOMEN', search } },
  result: { data: { stores: list } },
  maxUsageCount: 5,
});

const onApply = jest.fn();
const onClose = jest.fn();

function open(initial: FeedFilters = NO_FILTERS, mocks: MockedResponse[] = [options()], initialTab?: FilterTab) {
  return render(
    <GestureHandlerRootView>
      <MockedProvider mocks={mocks} cache={createCache()}>
        <FiltersScreen gender="WOMEN" initial={initial} initialTab={initialTab} onApply={onApply} onClose={onClose} />
      </MockedProvider>
    </GestureHandlerRootView>,
  );
}

const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
const show = () => fireEvent.press(screen.getByRole('button', { name: 'Show results' }));

beforeEach(() => jest.clearAllMocks());

describe('Filters', () => {
  it("opens on Price with Core's range, ₹0 to the next ₹1,000 above the dearest piece, and the seven tabs", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Filters' })).toBeTruthy();
    expect(await screen.findByText('₹0 – ₹5,000+')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((element) => element.props.accessibilityLabel)).toEqual([
      'Price',
      'Discount',
      'Stores',
      'Product',
      'Color',
      'Material',
      'Location',
    ]);
    expect(screen.getByRole('tab', { name: 'Price' }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it('shows how many are picked on each tab', async () => {
    await open({ ...NO_FILTERS, colors: ['BLUE', 'BLACK'], minDiscountPercent: 20 });
    expect(screen.getByRole('tab', { name: 'Color, 2 picked' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Discount, 1 picked' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Price' })).toBeTruthy();
  });

  it('keeps nothing on Close or ✕, and everything picked on Show results', async () => {
    await open();
    await tab('Color');
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Blue' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close filters' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onApply).not.toHaveBeenCalled();
    await show();
    expect(onApply).toHaveBeenCalledWith({ ...NO_FILTERS, colors: ['BLUE'] });
  });

  it('picks one discount, moves it, and takes it off when tapped again', async () => {
    await open();
    await tab('Discount');
    expect(screen.getByText('Pick one')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: '20% off or more' }));
    await fireEvent.press(screen.getByRole('radio', { name: '30% off or more' }));
    expect(screen.getByRole('radio', { name: '20% off or more' }).props.accessibilityState).toMatchObject({
      checked: false,
    });
    await show();
    expect(onApply).toHaveBeenLastCalledWith({ ...NO_FILTERS, minDiscountPercent: 30 });
    await fireEvent.press(screen.getByRole('radio', { name: '30% off or more' }));
    await show();
    expect(onApply).toHaveBeenLastCalledWith(NO_FILTERS);
  });

  it("lists Core's product types, colours, materials and cities, and keeps a pick Core no longer offers", async () => {
    await open({ ...NO_FILTERS, categories: [{ slug: 'sarees', name: 'Sarees' }] });
    await tab('Product');
    expect(await screen.findByRole('checkbox', { name: 'Kurtas' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Sarees' }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Sarees' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Jackets' }));
    await tab('Material');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Cotton' }));
    await tab('Location');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Mumbai' }));
    await tab('Color');
    expect(screen.getAllByRole('checkbox').map((element) => element.props.accessibilityLabel)).toEqual([
      'Black',
      'Blue',
      'Green',
    ]);
    await show();
    expect(onApply).toHaveBeenCalledWith({
      ...NO_FILTERS,
      categories: [{ slug: 'jackets', name: 'Jackets' }],
      materials: ['cotton'],
      cities: ['Mumbai'],
    });
  });

  it('lists local stores with their city, then big labels, and searches Core', async () => {
    await open(NO_FILTERS, [options(), stores('', [bulbul, fasino, zara]), stores('fas', [fasino])]);
    await tab('Stores');
    expect(await screen.findByText('LOCAL STORES')).toBeTruthy();
    expect(screen.getByText('BIG LABELS')).toBeTruthy();
    expect(screen.getAllByRole('checkbox').map((element) => element.props.accessibilityLabel)).toEqual([
      'Bulbul Fashions, Mumbai',
      'Fasino, Ahmedabad',
      'Zara, Big label',
    ]);
    expect(screen.getByPlaceholderText('Search 3 stores')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Zara, Big label' }));
    await fireEvent.changeText(screen.getByLabelText('Search stores'), 'fas');
    await waitFor(() => expect(screen.queryByText('BIG LABELS')).toBeNull());
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Fasino, Ahmedabad' }));
    await show();
    const picked: StorePick[] = [
      { kind: 'LABEL', brand: 'Zara', name: 'Zara' },
      { kind: 'LOCAL', vendorId: 'v-1', name: 'Fasino' },
    ];
    expect(onApply).toHaveBeenCalledWith({ ...NO_FILTERS, stores: picked });
  });

  it("stops at Core's 20 big labels and says so", async () => {
    const twenty: StorePick[] = Array.from({ length: 20 }, (_, n) => ({
      kind: 'LABEL',
      brand: `B${n}`,
      name: `B${n}`,
    }));
    await open({ ...NO_FILTERS, stores: twenty }, [options(), stores('', [zara])]);
    await tab('Stores');
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Zara, Big label' }));
    expect(screen.getByText('Pick up to 20 big labels.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Zara, Big label' }).props.accessibilityState).toMatchObject({
      checked: false,
    });
  });

  it('sets the price by typing, by a screen reader, and by a finger on the slider', async () => {
    await open();
    expect(await screen.findByText('₹0 – ₹5,000+')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Max'), '3,000');
    await fireEvent(screen.getByLabelText('Max'), 'endEditing');
    expect(screen.getByText('₹0 – ₹3,000')).toBeTruthy();

    await fireEvent(screen.getByTestId('price-low'), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    expect(screen.getByText('₹500 – ₹3,000')).toBeTruthy();

    await fireEvent(screen.getByTestId('price-slider'), 'layout', { nativeEvent: { layout: { width: 500 } } });
    await act(async () => {
      const pan = createGestureController('price-pan');
      pan.begin({ x: 450 });
      pan.activate();
      pan.update({ x: 450 });
      pan.end({ x: 450 });
      await Promise.resolve();
    });
    expect(screen.getByText('₹500 – ₹4,500')).toBeTruthy();

    await show();
    expect(onApply).toHaveBeenCalledWith({ ...NO_FILTERS, minPricePaise: 50_000, maxPricePaise: 450_000 });
  });

  it('puts a box back when what was typed is not a price', async () => {
    await open({ ...NO_FILTERS, maxPricePaise: 300_000 });
    await fireEvent.changeText(screen.getByLabelText('Max'), 'cheap');
    await fireEvent(screen.getByLabelText('Max'), 'endEditing');
    expect(screen.getByLabelText('Max').props.value).toBe('₹3,000');
  });

  it('clears everything on Clear all, kept only once Show results is pressed', async () => {
    await open({ ...NO_FILTERS, colors: ['BLUE'], minDiscountPercent: 20, maxPricePaise: 300_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.queryByRole('tab', { name: /picked/ })).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    await show();
    expect(onApply).toHaveBeenCalledWith(NO_FILTERS);
  });

  it('opens on the tab it was asked for', async () => {
    await open(NO_FILTERS, [options()], 'color');
    expect(screen.getByRole('tab', { name: 'Color' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(await screen.findByRole('checkbox', { name: 'Blue' })).toBeTruthy();
  });

  it('says so when the choices cannot load, and tries again', async () => {
    await open(NO_FILTERS, [
      {
        request: { query: FEED_FILTER_OPTIONS, variables: { gender: 'WOMEN' } },
        error: new Error('Network request failed'),
      },
      options(),
    ]);
    await tab('Color');
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('checkbox', { name: 'Blue' })).toBeTruthy();
  });
});
