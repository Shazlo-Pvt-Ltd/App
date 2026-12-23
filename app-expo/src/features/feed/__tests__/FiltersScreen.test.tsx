import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { diffColours, findLightOnlyColours, lightColors, SchemeProvider, type HostTree } from '../../../test/theme';
import type { ColorScheme } from '../../../ui';
import { fontFamily } from '../../../ui';
import { FEED_FILTER_OPTIONS, FILTER_BRANDS } from '../api/filterOptions';
import { DEFAULT_FILTERS, MAX_PER_LIST, type FeedFilters, type FilterSection } from '../domain/filters';
import { feedFiltersStore } from '../hooks/useFeedFilters';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import { FiltersScreen, LIMIT_NOTE_MS, type FiltersScreenProps } from '../screens/FiltersScreen';

jest.mock('../../../session/SessionProvider', () => ({
  useSessionState: () => ({ status: 'customer', uid: 'filters-u1' }),
}));

beforeAll(() => {
  initI18n();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

type Gender = 'WOMEN' | 'MEN' | null;

const VENDOR = '6f3b2a10-0000-4000-8000-000000000001';
const VENDOR_2 = '6f3b2a10-0000-4000-8000-000000000002';

const category = (slug: string, name: string, count = 10) => ({ __typename: 'CategoryOption', slug, name, count });
const material = (name: string, count = 10) => ({ __typename: 'MaterialOption', name, count });

const womenOptions = {
  __typename: 'FilterOptions',
  priceRange: { __typename: 'PriceRange', minPaise: 49_900, maxPaise: 500_000 },
  categories: [
    category('kurtas', 'Kurtas'),
    category('dresses', 'Dresses'),
    category('tops-co-ords', 'Tops / Co-ords'),
    category('sarees', 'Sarees'),
  ],
  colors: ['BLACK', 'BLUE', 'PINK'],
  materials: [material('cotton'), material('Silk'), material('denim / chanderi')],
};

const menOptions = {
  __typename: 'FilterOptions',
  priceRange: { __typename: 'PriceRange', minPaise: 30_000, maxPaise: 400_000 },
  categories: [category('kurtas', 'Kurtas'), category('shirts', 'Shirts')],
  colors: ['BLACK', 'WHITE'],
  materials: [material('cotton'), material('linen')],
};

/** Both collections together: the women's options and the men's shirts. */
const allOptions = { ...womenOptions, categories: [...womenOptions.categories, category('shirts', 'Shirts')] };

const card = (fields: object) => ({
  __typename: 'StoreCard',
  vendorId: null,
  brand: null,
  city: null,
  logoUrl: null,
  previewImages: [],
  ...fields,
});
const zara = card({ kind: 'LABEL', brand: 'Zara', name: 'Zara', logoUrl: 'https://cdn.test/zara.png' });
const bulbul = card({
  kind: 'LOCAL',
  vendorId: VENDOR,
  name: 'Bulbul Fashions',
  city: 'Satellite',
  previewImages: ['https://cdn.test/bulbul-1.jpg'],
});
const kalki = card({ kind: 'LOCAL', vendorId: VENDOR_2, name: 'Kalki Studio', city: 'Navrangpura' });
// A local store with no vendor id has nothing to filter by: it is left out.
const ghost = card({ kind: 'LOCAL', name: 'Ghost Store' });

/** Every FeedFilterOptions and FilterBrands query answered, and each one's gender kept as it is sent. */
function core({
  options = (gender: Gender) => (gender === 'MEN' ? menOptions : gender === null ? allOptions : womenOptions),
  stores = () => [bulbul, kalki, zara, ghost],
}: {
  options?: (gender: Gender) => object;
  stores?: (gender: Gender) => object[];
} = {}) {
  const asked = { options: [] as Gender[], brands: [] as Gender[] };
  const mocks: MockedResponse[] = [
    {
      request: {
        query: FEED_FILTER_OPTIONS,
        variables: (variables: { gender: Gender }) => {
          asked.options.push(variables.gender);
          return true;
        },
      },
      result: (variables: { gender: Gender }) => ({ data: { feedFilterOptions: options(variables.gender) } }),
      maxUsageCount: Number.POSITIVE_INFINITY,
    },
    {
      request: {
        query: FILTER_BRANDS,
        variables: (variables: { gender: Gender }) => {
          asked.brands.push(variables.gender);
          return true;
        },
      },
      result: (variables: { gender: Gender }) => ({ data: { stores: stores(variables.gender) } }),
      maxUsageCount: Number.POSITIVE_INFINITY,
    },
  ];
  return { asked, mocks };
}

const onClose = jest.fn();
const onApplied = jest.fn();

/** What the shared filters hold when the sheet opens. */
function seed(filters: Partial<FeedFilters> = {}): FeedFilters {
  const seeded = { ...DEFAULT_FILTERS, ...filters };
  feedFiltersStore.bindIdentity('filters-u1');
  feedFiltersStore.setFilters(seeded);
  return feedFiltersStore.getSnapshot().filters;
}

async function open(mocks: readonly MockedResponse[] | HeldAnswers, props: Partial<FiltersScreenProps> = {}) {
  await render(
    <GestureHandlerRootView>
      <MockedProvider {...answersFrom(mocks)} cache={createCache()}>
        <FiltersScreen onClose={onClose} onApplied={onApplied} {...props} />
      </MockedProvider>
    </GestureHandlerRootView>,
  );
}

/** The rail's tab for a type; its name may go on to say how many picks are on. */
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });
const tabNames = () => screen.getAllByRole('tab').map((each) => each.props.accessibilityLabel as string);
/** The options have arrived: the pane is no longer busy, and no spinner stands in it. */
const loaded = () =>
  waitFor(() => {
    expect(screen.getByTestId('filters-pane').props.accessibilityState).toEqual({ busy: false });
    expect(screen.queryByLabelText('Loading the options')).toBeNull();
  });
async function choose(name: string) {
  await fireEvent.press(tab(name));
}

const chip = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(chip(name));
const shop = (name: RegExp) => screen.getByRole('checkbox', { name });
const minField = () => screen.getByLabelText('Min');
const maxField = () => screen.getByLabelText('Max');
const lowThumb = () => screen.getByRole('adjustable', { name: 'Lowest price' });
const highThumb = () => screen.getByRole('adjustable', { name: 'Highest price' });
/** The rail has no Show type: only the deck's top bar chooses the collection. */
const RAIL = ['Price', 'Shops', 'Category', 'Colour', 'Fabric'];
/** Digits typed one by one into a field that keeps the focus. */
async function typeInto(field: () => ReturnType<typeof minField>, digits: string) {
  await fireEvent(field(), 'focus');
  for (let length = 1; length <= digits.length; length += 1) {
    await fireEvent.changeText(field(), digits.slice(0, length));
  }
}

async function showResults() {
  await fireEvent.press(screen.getByRole('button', { name: 'Show results' }));
}

beforeEach(() => {
  jest.clearAllMocks();
  seed();
});

describe('Filters, a sheet with a side rail (A-SW-12 · 3)', () => {
  it('draws the title, the X, the rail of types with no Show and no Size, and Clear all beside Show results', async () => {
    const { mocks } = core();
    await open(mocks);
    await loaded();

    expect(screen.getByRole('header', { name: 'Filters' })).toHaveStyle({
      fontFamily: fontFamily.bold,
      fontSize: 22,
      color: lightColors.textPrimary,
    });
    expect(screen.getByRole('button', { name: 'Close' })).toHaveStyle({ width: 48, height: 48 });

    // The book's rail order, with no Show by the user's request; Size waits for Core.
    expect(tabNames()).toEqual(RAIL);
    expect(screen.queryByRole('tab', { name: /^Show/ })).toBeNull();
    expect(screen.queryByText('Size')).toBeNull();
    // The "Women and men together" tick is gone.
    expect(screen.queryByRole('checkbox', { name: 'Women and men together' })).toBeNull();
    expect(screen.queryByText('Women and men together')).toBeNull();
    // The collection is not a pick: it has no count anywhere.
    expect(screen.queryByTestId('filters-rail-show-count')).toBeNull();
    expect(screen.queryByTestId('filters-pane-show')).toBeNull();
    // With no section the first type, Price, is chosen and fills the pane.
    expect(tab('Price')).toBeSelected();
    expect(tab('Shops')).not.toBeSelected();
    expect(tab('Price')).toHaveStyle({ minHeight: 52 });
    expect(screen.getByTestId('filters-pane-price')).toBeTruthy();
    expect(lowThumb().props.accessibilityValue).toEqual({ min: 400, max: 5000, now: 400, text: '₹400' });

    expect(screen.getByRole('button', { name: 'Clear all' })).toHaveStyle({ borderColor: lightColors.borderButton });
    expect(screen.getByRole('button', { name: 'Show results' })).toHaveStyle({
      minHeight: 54,
      borderRadius: 12,
      backgroundColor: lightColors.brand,
    });
  });

  it("counts each type's picks in the rail, Price as one", async () => {
    seed({
      minPricePaise: 50_000,
      maxPricePaise: 300_000,
      categories: ['kurtas', 'dresses'],
      brands: ['Zara'],
      vendorIds: [VENDOR],
    });
    const { mocks } = core();
    await open(mocks);
    await loaded();

    expect(tabNames()).toEqual(['Price, 1 picked', 'Shops, 2 picked', 'Category, 2 picked', 'Colour', 'Fabric']);
    expect(within(screen.getByTestId('filters-rail-brand-count')).getByText('2')).toBeTruthy();
    expect(screen.queryByTestId('filters-rail-color-count')).toBeNull();

    // A pick counts at once.
    await choose('Colour');
    await press('Blue');
    expect(tab('Colour').props.accessibilityLabel).toBe('Colour, 1 picked');
  });

  it('swaps the pane for the type chosen in the rail', async () => {
    const { mocks } = core();
    await open(mocks);
    await loaded();

    await choose('Category');
    expect(tab('Category')).toBeSelected();
    expect(tab('Price')).not.toBeSelected();
    expect(screen.queryByTestId('filters-pane-price')).toBeNull();
    expect(screen.getByTestId('filters-pane-category')).toBeTruthy();
    for (const name of ['Kurtas', 'Dresses', 'Tops / Co-ords', 'Sarees']) expect(chip(name)).toBeTruthy();
    // The chosen row: the card colour and a navy bar on its left.
    expect(tab('Category')).toHaveStyle({ backgroundColor: lightColors.card });
    expect(tab('Price')).not.toHaveStyle({ backgroundColor: lightColors.card });
    expect(within(tab('Category')).getByTestId('filters-rail-bar')).toHaveStyle({
      width: 3,
      backgroundColor: lightColors.brand,
    });

    await choose('Fabric');
    for (const name of ['Cotton', 'Silk', 'Denim / Chanderi']) expect(chip(name)).toBeTruthy();
    expect(screen.queryByText('Kurtas')).toBeNull();

    await choose('Colour');
    for (const name of ['Black', 'Blue', 'Pink']) expect(chip(name)).toBeTruthy();

    // A chip ticks in the selected look and says so.
    await press('Pink');
    expect(chip('Pink').props.accessibilityState).toMatchObject({ selected: true });
    expect(chip('Pink')).toHaveStyle({ backgroundColor: lightColors.brandSoft, borderColor: lightColors.brand });
  });

  it('lists local shops with their city, then BIG LABELS, and the search narrows them on the phone', async () => {
    const { asked, mocks } = core();
    await open(mocks, { initialSection: 'brand' });
    await loaded();
    expect(tab('Shops')).toBeSelected();

    const field = screen.getByLabelText('Search 3 shops');
    expect(field.props.placeholder).toBe('Search 3 shops');
    expect(shop(/^Bulbul Fashions, Satellite$/)).toBeTruthy();
    expect(shop(/^Kalki Studio, Navrangpura$/)).toBeTruthy();
    expect(shop(/^Zara, Big label$/)).toBeTruthy();
    expect(screen.queryByText('Ghost Store')).toBeNull();
    expect(screen.getByText('BIG LABELS')).toBeTruthy();
    expect(screen.getByText('Big label')).toBeTruthy();
    // Local shops come first, the big labels after the caption.
    const order = screen.getAllByRole('checkbox').map((each) => each.props.accessibilityLabel as string);
    expect(order).toEqual(['Bulbul Fashions, Satellite', 'Kalki Studio, Navrangpura', 'Zara, Big label']);

    // The logo, else the first photo, else the initial.
    const photo = (id: string) => JSON.stringify(screen.getByTestId(`filters-shop-${id}-photo`).props.source);
    expect(photo('LABEL:Zara')).toContain('https://cdn.test/zara.png');
    expect(photo(`LOCAL:${VENDOR}`)).toContain('https://cdn.test/bulbul-1.jpg');
    expect(screen.queryByTestId(`filters-shop-LOCAL:${VENDOR_2}-photo`)).toBeNull();
    expect(within(shop(/^Kalki Studio/)).getByText('K', { includeHiddenElements: true })).toBeTruthy();

    await fireEvent.changeText(field, 'navrang');
    expect(shop(/^Kalki Studio/)).toBeTruthy();
    expect(screen.queryByText('Bulbul Fashions')).toBeNull();
    expect(screen.queryByText('BIG LABELS')).toBeNull();

    await fireEvent.changeText(field, 'ZA');
    expect(shop(/^Zara/)).toBeTruthy();
    expect(screen.getByText('BIG LABELS')).toBeTruthy();
    expect(screen.queryByText('Kalki Studio')).toBeNull();

    await fireEvent.changeText(field, 'nowhere');
    expect(screen.getByText('No shops match "nowhere".')).toBeTruthy();
    // Typing asks Core nothing.
    expect(asked.brands).toEqual(['WOMEN']);
  });

  it('ticks shops, a label by its brand and a local shop by its vendor', async () => {
    const { mocks } = core();
    await open(mocks, { initialSection: 'brand' });
    await loaded();

    await fireEvent.press(shop(/^Zara/));
    await fireEvent.press(shop(/^Bulbul Fashions/));
    expect(shop(/^Zara/)).toBeChecked();
    expect(shop(/^Bulbul Fashions/)).toBeChecked();
    expect(shop(/^Kalki Studio/)).not.toBeChecked();
    expect(tab('Shops').props.accessibilityLabel).toBe('Shops, 2 picked');

    await fireEvent.press(shop(/^Bulbul Fashions/));
    expect(shop(/^Bulbul Fashions/)).not.toBeChecked();
    await fireEvent.press(shop(/^Kalki Studio/));
    await showResults();

    expect(feedFiltersStore.getSnapshot().filters).toEqual({
      ...DEFAULT_FILTERS,
      brands: ['Zara'],
      vendorIds: [VENDOR_2],
    });
  });

  it('writes every pick to the shared filters on Show results, then goes back', async () => {
    const { mocks } = core();
    await open(mocks, { initialSection: 'price' });
    await loaded();

    // One step up from the lowest price, as a screen reader moves the thumb.
    await fireEvent(lowThumb(), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(minField().props.value).toBe('₹500');
    await choose('Category');
    await press('Kurtas');
    await press('Tops / Co-ords');
    await choose('Fabric');
    await press('Cotton');
    await choose('Colour');
    await press('Blue');
    await choose('Shops');
    await fireEvent.press(shop(/^Zara/));
    await fireEvent.press(shop(/^Bulbul Fashions/));

    await showResults();

    expect(feedFiltersStore.getSnapshot().filters).toEqual({
      ...DEFAULT_FILTERS,
      gender: 'WOMEN',
      // Only the low end left its bound, so only the minimum is sent.
      minPricePaise: 50_000,
      maxPricePaise: null,
      categories: ['kurtas', 'tops-co-ords'],
      // Fabric names go as Core gives them.
      fabrics: ['cotton'],
      colors: ['BLUE'],
      brands: ['Zara'],
      vendorIds: [VENDOR],
    });
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes with the X or a tap on the dimmed deck, writing nothing', async () => {
    const seeded = seed({ categories: ['sarees'] });
    const { mocks } = core();
    await open(mocks, { initialSection: 'category' });
    await loaded();
    await press('Kurtas');

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('filters-scrim', { includeHiddenElements: true }));
    expect(onClose).toHaveBeenCalledTimes(2);

    expect(onApplied).not.toHaveBeenCalled();
    expect(feedFiltersStore.getSnapshot().filters).toBe(seeded);
  });

  it('clears every pick but keeps the collection, and changes nothing on the deck until Show results', async () => {
    const seeded = seed({ gender: 'MEN', categories: ['kurtas'], colors: ['WHITE'], minPricePaise: 100_000 });
    const { mocks } = core();
    await open(mocks, { initialSection: 'category' });
    await loaded();
    await press('Shirts');
    expect(tab('Category').props.accessibilityLabel).toBe('Category, 2 picked');

    await fireEvent.press(screen.getByRole('button', { name: 'Clear all' }));

    expect(chip('Kurtas').props.accessibilityState).toMatchObject({ selected: false });
    expect(chip('Shirts').props.accessibilityState).toMatchObject({ selected: false });
    expect(tabNames()).toEqual(RAIL);
    expect(feedFiltersStore.getSnapshot().filters).toBe(seeded);

    await showResults();
    expect(feedFiltersStore.getSnapshot().filters).toEqual({ ...DEFAULT_FILTERS, gender: 'MEN' });
  });

  it('has no collection control: only the deck top bar chooses it', async () => {
    const { mocks } = core();
    await open(mocks);
    await loaded();

    expect(screen.queryByTestId('filters-collection')).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryAllByRole('radio')).toEqual([]);
    for (const name of [/^Women$/i, /^Men$/i, /^Female$/, /^Male$/, /^All$/, /^Show$/]) {
      expect(screen.queryByText(name)).toBeNull();
      expect(screen.queryByLabelText(name)).toBeNull();
    }
  });

  it('asks Core for the options of the collection the shared filters hold, and keeps it on Show results', async () => {
    seed({ gender: 'MEN', categories: ['kurtas', 'dresses'], colors: ['BLUE', 'BLACK'], fabrics: ['Silk', 'cotton'] });
    const { asked, mocks } = core();
    await open(mocks);
    await loaded();
    expect(asked.options).toEqual(['MEN']);
    expect(asked.brands).toEqual(['MEN']);

    // Kurtas, black and cotton are offered for men; dresses, blue and silk are not, so they drop.
    expect(tabNames()).toEqual(['Price', 'Shops', 'Category, 1 picked', 'Colour, 1 picked', 'Fabric, 1 picked']);
    await choose('Category');
    for (const name of ['Kurtas', 'Shirts']) expect(chip(name)).toBeTruthy();
    expect(screen.queryByText('Dresses')).toBeNull();
    expect(chip('Kurtas').props.accessibilityState).toMatchObject({ selected: true });

    await showResults();
    expect(feedFiltersStore.getSnapshot().filters).toEqual({
      ...DEFAULT_FILTERS,
      gender: 'MEN',
      categories: ['kurtas'],
      colors: ['BLACK'],
      fabrics: ['cotton'],
    });
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it('asks for both collections, sending no gender, when the shared filters hold All', async () => {
    seed({ gender: 'ALL', categories: ['dresses', 'shirts'] });
    const { asked, mocks } = core();
    await open(mocks, { initialSection: 'category' });
    await loaded();
    expect(asked.options).toEqual([null]);

    expect(chip('Shirts').props.accessibilityState).toMatchObject({ selected: true });
    expect(chip('Dresses').props.accessibilityState).toMatchObject({ selected: true });
    await showResults();

    expect(feedFiltersStore.getSnapshot().filters).toEqual({
      ...DEFAULT_FILTERS,
      gender: 'ALL',
      categories: ['dresses', 'shirts'],
    });
  });

  it('leaves Shops out when opened from a store, and keeps the shop picks as they are', async () => {
    seed({ gender: 'MEN', brands: ['Mango'], vendorIds: [VENDOR], categories: ['kurtas'] });
    const { asked, mocks } = core();
    // A Shops pill cannot open it here: the first type, Price, is chosen instead.
    await open(mocks, { hideBrand: true, initialSection: 'brand' });
    await loaded();

    expect(tabNames()).toEqual(['Price', 'Category, 1 picked', 'Colour', 'Fabric']);
    expect(tab('Price')).toBeSelected();
    expect(screen.queryByText('Zara')).toBeNull();
    // The store's deck shares the collection: its options are asked for, but no shops.
    expect(asked.options).toEqual(['MEN']);
    expect(asked.brands).toEqual([]);

    await fireEvent.press(screen.getByRole('button', { name: 'Clear all' }));
    await showResults();

    expect(feedFiltersStore.getSnapshot().filters).toEqual({
      ...DEFAULT_FILTERS,
      gender: 'MEN',
      brands: ['Mango'],
      vendorIds: [VENDOR],
    });
  });

  it('shows prices in rupees and keeps the fields and the thumbs together, clamping a field when it is left', async () => {
    seed({ minPricePaise: 50_000, maxPricePaise: 300_000 });
    const { mocks } = core();
    await open(mocks, { initialSection: 'price' });
    await loaded();
    expect(minField().props.value).toBe('₹500');
    expect(maxField().props.value).toBe('₹3,000');

    // A price that fits moves its thumb as it is typed.
    await fireEvent(minField(), 'focus');
    expect(minField().props.value).toBe('500');
    await fireEvent.changeText(minField(), '1200');
    expect(lowThumb().props.accessibilityValue).toMatchObject({ now: 1200 });

    // One above the maximum waits until the field is left, then stops at the maximum.
    await fireEvent.changeText(minField(), '9000');
    expect(lowThumb().props.accessibilityValue).toMatchObject({ now: 1200 });
    await fireEvent(minField(), 'blur');
    expect(minField().props.value).toBe('₹3,000');

    // Past the top of the range: held at the bound, which sends no maximum.
    await fireEvent(maxField(), 'focus');
    await fireEvent.changeText(maxField(), '₹99,999');
    await fireEvent(maxField(), 'blur');
    expect(maxField().props.value).toBe('₹5,000');

    await fireEvent(minField(), 'focus');
    await fireEvent.changeText(minField(), '1234');
    await fireEvent(minField(), 'blur');
    // Snapped to the ₹100 grid.
    expect(minField().props.value).toBe('₹1,200');

    await showResults();
    expect(feedFiltersStore.getSnapshot().filters).toMatchObject({ minPricePaise: 120_000, maxPricePaise: null });
  });

  // Show results does not take the focus, and Android's Back hides the keyboard without leaving the
  // field, so a field can still be being typed in when the sheet is applied.
  it('applies a Max still being typed as leaving it would, not the last price that fitted', async () => {
    seed({ minPricePaise: 50_000, maxPricePaise: 300_000 });
    const { mocks } = core();
    await open(mocks, { initialSection: 'price' });
    await loaded();

    // 1300 fitted on the way to 13000, which is past the top of the range (₹5,000).
    await typeInto(maxField, '13000');
    expect(highThumb().props.accessibilityValue).toMatchObject({ now: 1300 });

    await showResults();

    expect(feedFiltersStore.getSnapshot().filters).toMatchObject({ minPricePaise: 50_000, maxPricePaise: null });
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it('applies a Min still being typed above the Max at the Max, not as the prefix that fitted', async () => {
    seed({ minPricePaise: 50_000, maxPricePaise: 300_000 });
    const { mocks } = core();
    await open(mocks, { initialSection: 'price' });
    await loaded();

    await typeInto(minField, '4000');
    expect(lowThumb().props.accessibilityValue).toMatchObject({ now: 400 });

    await showResults();

    expect(feedFiltersStore.getSnapshot().filters).toMatchObject({ minPricePaise: 300_000, maxPricePaise: 300_000 });
  });

  it('refuses a 21st category and says so under the pane for a few seconds', async () => {
    const many = Array.from({ length: MAX_PER_LIST + 1 }, (_, index) =>
      category(`category-${index + 1}`, `Category ${index + 1}`),
    );
    const picked = many.slice(0, MAX_PER_LIST).map((each) => each.slug);
    seed({ categories: picked });
    const { mocks } = core({ options: () => ({ ...womenOptions, categories: many }) });
    await open(mocks, { initialSection: 'category' });
    await loaded();
    jest.useFakeTimers();

    await press('Category 21');

    expect(chip('Category 21').props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.getByText('You can pick up to 20.')).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(LIMIT_NOTE_MS);
    });
    expect(screen.queryByText('You can pick up to 20.')).toBeNull();

    // Letting one go makes room again.
    await press('Category 1');
    await press('Category 21');
    expect(chip('Category 21').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('shows every type in the rail and a spinner in the pane while the options load, and still applies', async () => {
    seed({ gender: 'MEN' });
    // The options never arrive before the test is done: it applies while they load.
    const { mocks } = core();
    await open(heldAnswers(mocks), { initialSection: 'color' });

    expect(tabNames()).toEqual(RAIL);
    expect(tab('Colour')).toBeSelected();
    expect(screen.getAllByLabelText('Loading the options')).toHaveLength(1);

    await showResults();

    expect(feedFiltersStore.getSnapshot().filters).toEqual({ ...DEFAULT_FILTERS, gender: 'MEN' });
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it('leaves out a type with nothing to offer, and Price when Core has no range', async () => {
    const { mocks } = core({
      options: () => ({ ...womenOptions, priceRange: null, colors: [] }),
      stores: () => [],
    });
    await open(mocks, { initialSection: 'price' });
    await loaded();

    expect(tabNames()).toEqual(['Category', 'Fabric']);
    // Price has nothing to offer, so the first type left is chosen.
    expect(tab('Category')).toBeSelected();
  });

  it('says when it is offline, and Try again asks again', async () => {
    let failing = true;
    const { mocks } = core();
    const offline: MockedResponse = {
      request: { query: FEED_FILTER_OPTIONS, variables: () => failing },
      error: new Error('Network request failed'),
      maxUsageCount: Number.POSITIVE_INFINITY,
    };
    await open([offline, ...mocks]);

    expect(await screen.findByText('You are offline. Filter options show when you are back online.')).toBeTruthy();
    // No rail at all; the error and Try again show in the pane.
    expect(screen.queryByTestId('filters-rail')).toBeNull();
    expect(screen.queryAllByRole('tab')).toEqual([]);
    const pane = within(screen.getByTestId('filters-pane'));
    expect(pane.getByText('You are offline. Filter options show when you are back online.')).toBeTruthy();
    expect(pane.getByRole('button', { name: 'Try again' })).toBeTruthy();

    failing = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(tabNames()).toEqual(RAIL));
    expect(screen.queryByText('You are offline. Filter options show when you are back online.')).toBeNull();
  });

  it('says the options could not load when Core refuses, and still applies what was picked', async () => {
    seed({ categories: ['kurtas'] });
    const refused: MockedResponse = {
      request: { query: FILTER_BRANDS, variables: { gender: 'WOMEN' } },
      result: { errors: [{ message: 'Too many requests', extensions: { code: 'rate_limited' } }] },
    };
    const { mocks } = core();
    await open([refused, ...mocks]);

    expect(await screen.findByText('Could not load the filter options.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByTestId('filters-rail')).toBeNull();
    expect(within(screen.getByTestId('filters-pane')).getByText('Could not load the filter options.')).toBeTruthy();

    await showResults();
    expect(feedFiltersStore.getSnapshot().filters).toMatchObject({ gender: 'WOMEN', categories: ['kurtas'] });
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it.each<[FilterSection | undefined, string]>([
    [undefined, 'Price'],
    ['all', 'Price'],
    ['price', 'Price'],
    ['brand', 'Shops'],
    ['category', 'Category'],
    ['color', 'Colour'],
    ['fabric', 'Fabric'],
  ])('opened at %s, chooses %s in the rail', async (section, name) => {
    const { mocks } = core();
    await open(mocks, { initialSection: section });
    await loaded();
    expect(tab(name)).toBeSelected();
    expect(screen.getAllByRole('tab', { selected: true })).toHaveLength(1);
  });
});

describe('Filters in each theme (S-16, A-SW-12 · 3)', () => {
  const HIDDEN = { includeHiddenElements: true };

  /** The sheet on a type, with picks in Price, Shops and Category, in a scheme. */
  async function openIn(scheme: ColorScheme, section: FilterSection) {
    seed({ categories: ['kurtas'], vendorIds: [VENDOR], minPricePaise: 50_000 });
    const { mocks } = core();
    const result = await render(
      <SchemeProvider scheme={scheme}>
        <GestureHandlerRootView>
          <MockedProvider mocks={mocks} cache={createCache()}>
            <FiltersScreen onClose={onClose} onApplied={onApplied} initialSection={section} />
          </MockedProvider>
        </GestureHandlerRootView>
      </SchemeProvider>,
    );
    await loaded();
    if (section === 'price') {
      // The slider is measured, so its span and thumbs show.
      await fireEvent(screen.getByTestId('filters-price-slider'), 'layout', {
        nativeEvent: { layout: { width: 220, height: 44 } },
      });
    }
    return result;
  }

  it('draws the dark sheet: #1A1512 sheet and chosen row, the rail a step darker, amber marks', async () => {
    const result = await openIn('dark', 'brand');
    expect(screen.getByTestId('filters-scrim', { includeHiddenElements: true })).toHaveStyle({
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
    });
    expect(screen.getByTestId('filters-sheet')).toHaveStyle({ backgroundColor: '#1A1512', borderTopLeftRadius: 24 });
    expect(screen.getByTestId('filters-footer')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(screen.getByTestId('filters-rail')).toHaveStyle({ backgroundColor: '#0E0B09' });
    expect(screen.getByRole('header', { name: 'Filters' })).toHaveStyle({ color: '#FFFCE3' });

    // The chosen row on the sheet's colour with an amber bar; the badge #241D19 with a paper count.
    expect(tab('Shops')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(within(tab('Shops')).getByTestId('filters-rail-bar')).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByTestId('filters-rail-category-count')).toHaveStyle({ backgroundColor: '#241D19' });
    expect(within(screen.getByTestId('filters-rail-category-count')).getByText('1')).toHaveStyle({
      color: '#FFFCE3',
    });
    expect(within(tab('Category')).getByText('Category')).toHaveStyle({ color: '#D9CFC2' });

    // The search field #1A1512 with a #4A3F37 border and the dark cursor.
    const field = screen.getByLabelText('Search 3 shops');
    expect(field.props.cursorColor).toBe('#FFFCE3');
    expect(screen.getByTestId('filters-shop-search-field')).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });

    // The X's circle #241D19; Show results amber with an ink label.
    expect(screen.getByRole('button', { name: 'Show results' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('Show results')).toHaveStyle({ color: '#17120E' });
    within(screen.getByRole('button', { name: 'Close' }))
      .getAllByText(/./, HIDDEN)
      .forEach((text) => expect(text).toHaveStyle({ color: '#FFFCE3' }));

    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('keeps the light sheet white with a soft grey rail', async () => {
    await openIn('light', 'brand');
    expect(screen.getByTestId('filters-sheet')).toHaveStyle({ backgroundColor: '#FFFFFF' });
    expect(screen.getByTestId('filters-rail')).toHaveStyle({ backgroundColor: '#F5F5F7' });
    expect(tab('Shops')).toHaveStyle({ backgroundColor: '#FFFFFF' });
    expect(screen.getByTestId('filters-rail-category-count')).toHaveStyle({ backgroundColor: '#E7EFF6' });
    expect(screen.getByLabelText('Search 3 shops').props.cursorColor).toBeUndefined();
  });

  // 'all' opens on the first type, Price.
  it.each<FilterSection>(['all', 'price', 'brand', 'category'])(
    'changes every colour between the themes on the %s pane',
    async (section) => {
      const light = await openIn('light', section);
      const lightTree = light.toJSON() as HostTree;
      await light.unmount();
      const dark = await openIn('dark', section);
      const darkTree = dark.toJSON() as HostTree;
      expect(findLightOnlyColours(darkTree)).toEqual([]);
      expect(diffColours(lightTree, darkTree)).toEqual([]);
    },
  );
});
