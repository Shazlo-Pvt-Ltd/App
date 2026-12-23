import Ionicons from '@expo/vector-icons/Ionicons';
import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import type { ReactElement } from 'react';

import { fontFamily, type ColorScheme } from '../../../ui';
import { STORE_SEARCH_MAX, STORES, type StoreCollection } from '../api/stores';
import { STORE_SEARCH_DEBOUNCE_MS, StoresScreen } from '../screens/StoresScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';

beforeAll(() => {
  initI18n();
});

afterEach(() => {
  jest.useRealTimers();
});

const VENDOR = '6f3b2a10-0000-4000-8000-000000000001';

const zara = {
  __typename: 'StoreCard',
  kind: 'LABEL',
  vendorId: null,
  brand: 'Zara',
  name: 'Zara',
  genders: ['WOMEN', 'MEN'],
  previewImages: ['https://img.example/zara-1.jpg', 'https://img.example/zara-2.jpg'],
};
const bulbul = {
  __typename: 'StoreCard',
  kind: 'LOCAL',
  vendorId: VENDOR,
  brand: null,
  name: 'Bulbul Fashions',
  genders: ['UNISEX'],
  previewImages: ['https://img.example/bulbul-1.jpg'],
};
const bonkers = {
  __typename: 'StoreCard',
  kind: 'LABEL',
  vendorId: null,
  brand: 'Bonkers Corner',
  name: 'Bonkers Corner',
  genders: ['WOMEN'],
  previewImages: [],
};

const ask = (search = '', gender: 'WOMEN' | 'MEN' | null = 'WOMEN') => ({
  query: STORES,
  variables: { gender, search },
});

const answer = (stores: object[], search = '', gender: 'WOMEN' | 'MEN' | null = 'WOMEN'): MockedResponse => ({
  request: ask(search, gender),
  result: { data: { stores } },
});

/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };
/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);

const onOpenStore = jest.fn();

beforeEach(() => jest.clearAllMocks());

async function open(
  mocks: readonly MockedResponse[] | HeldAnswers,
  collection: StoreCollection = 'WOMEN',
  cache = createCache(),
  scheme?: ColorScheme,
) {
  const tree = (current: StoreCollection) => (
    <MockedProvider {...answersFrom(mocks)} cache={cache}>
      <StoresScreen collection={current} onOpenStore={onOpenStore} />
    </MockedProvider>
  );
  const draw = (ui: ReactElement) => (scheme ? renderInScheme(ui, scheme) : render(ui));
  const view = await draw(tree(collection));
  return { view, switchTo: (next: StoreCollection) => view.rerender(tree(next)) };
}

/** Answers every Stores query, and keeps the variables of each one as it is sent. */
function everyAsk(stores: (variables: { gender: string | null; search: string }) => object[]) {
  const asked: { gender: string | null; search: string }[] = [];
  const mock: MockedResponse = {
    request: {
      query: STORES,
      variables: (variables: { gender: string | null; search: string }) => {
        asked.push(variables);
        return true;
      },
    },
    result: (variables: { gender: string | null; search: string }) => ({ data: { stores: stores(variables) } }),
    maxUsageCount: Number.POSITIVE_INFINITY,
  };
  return { asked, mock };
}

describe('Stores', () => {
  it('draws the page, the search field and the caption as in S-38', async () => {
    await open([answer([zara])]);
    await screen.findByText('ZARA');
    expect(screen.getByRole('header', { name: 'Stores' })).toHaveStyle({
      fontFamily: fontFamily.bold,
      fontSize: 30,
      letterSpacing: -0.4,
      color: lightColors.textPrimary,
    });
    expect(screen.getByTestId('stores-search-field')).toHaveStyle({
      height: 46,
      marginHorizontal: 16,
      borderRadius: 14,
      backgroundColor: lightColors.card,
    });
    expect(screen.getByTestId('stores-search-field')).not.toHaveStyle({ borderWidth: 1 });
    const field = screen.getByLabelText('Search stores');
    expect(field.props.placeholder).toBe('Search stores');
    expect(field.props.placeholderTextColor).toBe(lightColors.placeholder);
    expect(field.props.returnKeyType).toBe('search');
    expect(field.props.autoCorrect).toBe(false);
    // Light keeps the phone's own cursor and handles.
    expect(field.props.cursorColor).toBeUndefined();
    expect(field.props.selectionHandleColor).toBeUndefined();
    expect(field).toHaveStyle({ fontFamily: fontFamily.regular, fontSize: 16, color: lightColors.textPrimary });
    expect(screen.getByText(glyph(Ionicons.glyphMap['search-outline']), HIDDEN)).toHaveStyle({
      fontSize: 22,
      color: lightColors.textTertiary,
    });
    expect(screen.getByText('Swipe one store at a time')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 14,
      color: lightColors.textTertiary,
    });
    expect(screen.getByTestId('stores-list').props.contentContainerStyle).toMatchObject({
      paddingTop: 5,
      paddingHorizontal: 12,
      paddingBottom: 16,
      gap: 8,
    });
  });

  it('shows each store with its name in capitals, its collections and two photos', async () => {
    await open([answer([bonkers, bulbul, zara])]);
    const card = await screen.findByTestId('store-LABEL-Zara');
    expect(card).toHaveStyle({ minHeight: 104, borderRadius: 16, backgroundColor: lightColors.card });
    expect(card).not.toHaveStyle({ borderWidth: 1 });
    expect(screen.getByText('ZARA')).toHaveStyle({
      fontFamily: fontFamily.bold,
      fontSize: 18,
      lineHeight: 20.7,
      color: lightColors.textPrimary,
    });
    expect(screen.getByText('ZARA').props.numberOfLines).toBe(2);
    expect(screen.getAllByText('Women · Men')).toHaveLength(2);
    expect(screen.getAllByText('Women · Men')[0]).toHaveStyle({
      fontFamily: fontFamily.regular,
      fontSize: 14,
      color: lightColors.textTertiary,
      marginTop: 4,
    });
    // A unisex store counts for both collections.
    expect(screen.getByText('BULBUL FASHIONS')).toBeTruthy();
    expect(screen.getByText('BONKERS CORNER')).toBeTruthy();
    expect(screen.getByText('Women')).toBeTruthy();

    for (const [index, uri] of zara.previewImages.entries()) {
      const photo = screen.getByTestId(`store-LABEL-Zara-photo-${index}`);
      expect(JSON.stringify(photo.props.source)).toContain(uri);
      expect(photo).toHaveStyle({ width: 58, height: 80, borderRadius: 8 });
    }
    // A missing photo is a grey box of the same size.
    expect(screen.getByTestId(`store-LOCAL-${VENDOR}-photo-0`)).toBeTruthy();
    expect(screen.getByTestId(`store-LOCAL-${VENDOR}-photo-1-none`)).toHaveStyle({
      width: 58,
      height: 80,
      backgroundColor: lightColors.cardPlaceholder,
    });
    expect(screen.getByTestId('store-LABEL-Bonkers Corner-photo-0-none')).toBeTruthy();
    expect(screen.getAllByText(glyph(Ionicons.glyphMap['chevron-forward']), HIDDEN)[0]).toHaveStyle({
      fontSize: 20,
      color: lightColors.textPrimary,
    });
  });

  it("opens a local store by its vendor and a big label by its brand, with the store's name read out", async () => {
    await open([answer([bulbul, zara])]);
    const label = await screen.findByRole('button', { name: 'Zara, Women, Men' });
    expect(label.props.accessibilityHint).toBe("Opens this store's deck");
    await fireEvent.press(label);
    expect(onOpenStore).toHaveBeenLastCalledWith({ kind: 'LABEL', id: 'Zara', name: 'Zara' });
    await fireEvent.press(screen.getByRole('button', { name: 'Bulbul Fashions, Women, Men' }));
    expect(onOpenStore).toHaveBeenLastCalledWith({ kind: 'LOCAL', id: VENDOR, name: 'Bulbul Fashions' });
  });

  it('leaves out a card that could open nothing', async () => {
    await open([
      answer([
        { ...zara, brand: null },
        { ...bulbul, vendorId: null },
        { ...bonkers, kind: 'LABEL' },
      ]),
    ]);
    expect(await screen.findByText('BONKERS CORNER')).toBeTruthy();
    expect(screen.queryByText('ZARA')).toBeNull();
    expect(screen.queryByText('BULBUL FASHIONS')).toBeNull();
  });

  it('shows four grey cards while the stores load', async () => {
    const answers = heldAnswers([answer([zara])]);
    await open(answers);
    const loading = screen.getByLabelText('Loading stores');
    expect(loading.props.accessibilityState).toEqual({ busy: true });
    expect(screen.getByTestId('stores-loading').children).toHaveLength(4);
    const skeleton = screen.getByTestId('stores-loading').children[0] as { children: unknown[] };
    expect(skeleton).toHaveStyle({ backgroundColor: lightColors.skeletonCard });
    expect(skeleton.children[0]).toHaveStyle({ backgroundColor: lightColors.skeletonBlock });
    await act(async () => answers.release());
    expect(await screen.findByText('ZARA')).toBeTruthy();
    expect(screen.queryByLabelText('Loading stores')).toBeNull();
  });

  it('asks Core once when typing pauses, with the trimmed text, not once per key', async () => {
    jest.useFakeTimers();
    const { asked, mock } = everyAsk(({ search }) => (search === 'za' ? [zara] : [bulbul, zara]));
    await open([mock]);
    expect(await screen.findByText('BULBUL FASHIONS')).toBeTruthy();
    expect(asked).toEqual([{ gender: 'WOMEN', search: '' }]);

    const field = screen.getByLabelText('Search stores');
    await fireEvent.changeText(field, 'z');
    await act(async () => {
      jest.advanceTimersByTime(STORE_SEARCH_DEBOUNCE_MS - 100);
    });
    await fireEvent.changeText(field, 'za ');
    await act(async () => {
      jest.advanceTimersByTime(STORE_SEARCH_DEBOUNCE_MS - 1);
    });
    expect(asked).toHaveLength(1);

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await waitFor(() => expect(screen.queryByText('BULBUL FASHIONS')).toBeNull());
    expect(await screen.findByText('ZARA')).toBeTruthy();
    expect(asked).toEqual([
      { gender: 'WOMEN', search: '' },
      { gender: 'WOMEN', search: 'za' },
    ]);
  });

  it("asks at once when the keyboard's search key is pressed", async () => {
    // Fake timers hold back the pause in typing, so only the search key can have asked.
    jest.useFakeTimers();
    const { asked, mock } = everyAsk(({ search }) => (search === 'bul' ? [bulbul] : [bulbul, zara]));
    await open([mock]);
    await screen.findByText('ZARA');
    expect(asked).toEqual([{ gender: 'WOMEN', search: '' }]);
    const field = screen.getByLabelText('Search stores');
    await fireEvent.changeText(field, ' bul');
    await fireEvent(field, 'submitEditing');
    await act(async () => {
      jest.advanceTimersByTime(0);
    });
    expect(asked).toEqual([
      { gender: 'WOMEN', search: '' },
      { gender: 'WOMEN', search: 'bul' },
    ]);
    await waitFor(() => expect(screen.queryByText('ZARA')).toBeNull());
    expect(await screen.findByText('BULBUL FASHIONS')).toBeTruthy();
    expect(screen.queryByText('ZARA')).toBeNull();

    // The pause that follows asks nothing more: Core already has the text.
    await act(async () => {
      jest.advanceTimersByTime(STORE_SEARCH_DEBOUNCE_MS);
    });
    expect(asked).toHaveLength(2);
  });

  it('stops the field at 80 characters, and never asks Core for more', async () => {
    const { asked, mock } = everyAsk(() => [zara]);
    await open([mock]);
    await screen.findByText('ZARA');
    const field = screen.getByLabelText('Search stores');
    expect(field.props.maxLength).toBe(STORE_SEARCH_MAX);
    expect(STORE_SEARCH_MAX).toBe(80);
    // A paste can arrive longer than maxLength on some keyboards: the field keeps the first 80.
    await fireEvent.changeText(field, 'a'.repeat(90));
    expect(screen.getByLabelText('Search stores').props.value).toBe('a'.repeat(80));
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]).toEqual({ gender: 'WOMEN', search: 'a'.repeat(80) });
  });

  it('lists the stores of the collection Discover shows, and every store for All', async () => {
    const { switchTo } = await open([answer([zara], '', null), answer([bulbul], '', 'MEN')], 'ALL');
    expect(await screen.findByText('ZARA')).toBeTruthy();
    await switchTo('MEN');
    expect(await screen.findByText('BULBUL FASHIONS')).toBeTruthy();
    expect(screen.queryByText('ZARA')).toBeNull();
  });

  it('says when there are no stores yet', async () => {
    await open([answer([])]);
    expect(await screen.findByText('No stores yet')).toBeTruthy();
    expect(screen.getByText('Stores show here as they join Shazlo.')).toBeTruthy();
    expect(screen.queryByText('Swipe one store at a time')).toBeNull();
  });

  it('says when no store matches the search', async () => {
    await open([answer([zara]), answer([], 'xyz')]);
    await screen.findByText('ZARA');
    await fireEvent.changeText(screen.getByLabelText('Search stores'), 'xyz ');
    expect(await screen.findByText('No stores match "xyz".')).toBeTruthy();
    expect(screen.queryByText('No stores yet')).toBeNull();
  });

  it('says when the stores could not load, and tries again', async () => {
    await open([
      {
        request: ask(),
        result: { errors: [{ message: 'Slow down', extensions: { code: 'rate_limited' } }] },
      },
      answer([zara]),
    ]);
    expect(await screen.findByText('Could not load stores.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('ZARA')).toBeTruthy();
  });

  it('says when it is offline, and tries again', async () => {
    await open([{ request: ask(), error: new Error('Network request failed') }, answer([zara])]);
    expect(await screen.findByText('You are offline. Stores show when you are back online.')).toBeTruthy();
    expect(screen.queryByText('Could not load stores.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('ZARA')).toBeTruthy();
  });

  it('keeps showing the stores it has when asking again fails', async () => {
    const cache = createCache();
    cache.writeQuery({ ...ask(), data: { stores: [zara] } as never });
    await open([{ request: ask(), error: new Error('Network request failed') }], 'WOMEN', cache);
    expect(await screen.findByText('ZARA')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByText('ZARA')).toBeTruthy();
    expect(screen.queryByText('You are offline. Stores show when you are back online.')).toBeNull();
  });
});

/** Stores drawn in `scheme` once the list is in; the tree is taken, then the screen unmounted. */
async function drawnTree(scheme: ColorScheme): Promise<HostTree> {
  const { view } = await open([answer([bonkers, bulbul, zara])], 'WOMEN', createCache(), scheme);
  await screen.findByText('ZARA');
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

describe('Stores in dark (S-38)', () => {
  it('draws the page, the search box, the cards and the text in the dark colours', async () => {
    const { view } = await open([answer([bonkers, bulbul, zara])], 'WOMEN', createCache(), 'dark');
    await screen.findByText('ZARA');
    expect(styleOf(view.toJSON() as HostNode)).toMatchObject({ backgroundColor: '#0E0B09' });
    expect(screen.getByRole('header', { name: 'Stores' })).toHaveStyle({ color: '#FFFCE3' });
    const search = screen.getByTestId('stores-search-field');
    expect(search).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(search).not.toHaveStyle({ borderWidth: 1 });
    const field = screen.getByLabelText('Search stores');
    expect(field.props.placeholderTextColor).toBe('#9A8E80');
    expect(field).toHaveStyle({ color: '#FFFCE3' });
    // The dark cursor (paper) and handles (amber).
    expect(field.props.cursorColor).toBe('#FFFCE3');
    expect(field.props.selectionHandleColor).toBe('#FAB62A');
    expect(screen.getByText(glyph(Ionicons.glyphMap['search-outline']), HIDDEN)).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Swipe one store at a time')).toHaveStyle({ color: '#B5AA9C' });
    const card = screen.getByTestId('store-LABEL-Zara');
    expect(card).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(card).not.toHaveStyle({ borderWidth: 1 });
    expect(screen.getByText('ZARA')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getAllByText('Women · Men')[0]).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByTestId(`store-LOCAL-${VENDOR}-photo-1-none`)).toHaveStyle({ backgroundColor: '#241D19' });
    expect(screen.getAllByText(glyph(Ionicons.glyphMap['chevron-forward']), HIDDEN)[0]).toHaveStyle({
      color: '#FFFCE3',
    });
  });

  it('draws no light-only colour, and changes every colour the design changes', async () => {
    const light = await drawnTree('light');
    const dark = await drawnTree('dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });

  it('draws the loading cards in the dark skeleton colours', async () => {
    const answers = heldAnswers([answer([zara])]);
    const { view } = await open(answers, 'WOMEN', createCache(), 'dark');
    const skeleton = screen.getByTestId('stores-loading').children[0] as { children: unknown[] };
    expect(skeleton).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(skeleton.children[0]).toHaveStyle({ backgroundColor: '#241D19' });
    expect(findLightOnlyColours(view.toJSON() as HostTree)).toEqual([]);
    await act(async () => answers.release());
    expect(await screen.findByText('ZARA')).toBeTruthy();
  });
});
