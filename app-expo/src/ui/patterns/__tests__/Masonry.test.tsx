import { FlashList } from '@shopify/flash-list';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet, Text, View } from 'react-native';

import { Masonry, masonryColumnWidth, type MasonryProps } from '../Masonry';

// The real FlashList draws the list; the stand-in only records the props it was given.
jest.mock('@shopify/flash-list', () => {
  const actual = jest.requireActual('@shopify/flash-list');
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    ...actual,
    FlashList: jest.fn((props: object) => createElement(actual.FlashList, props)),
  };
});

interface Tile {
  id: string;
}

const TILES: Tile[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
const HEIGHTS = [196, 250, 230];

function lastFlashListProps(): Record<string, unknown> {
  const calls = jest.mocked(FlashList).mock.calls as unknown as [Record<string, unknown>][];
  const last = calls.at(-1);
  if (!last) throw new Error('FlashList was not rendered');
  return last[0];
}

async function draw(props: Partial<MasonryProps<Tile>> = {}) {
  await render(
    <Masonry
      data={TILES}
      keyExtractor={(tile) => tile.id}
      rowGap={12}
      testID="grid"
      renderItem={({ item, index, columnWidth }) => (
        <View style={{ height: HEIGHTS[index % 3] }}>
          <Text>{`${item.id} ${index} ${columnWidth}`}</Text>
        </View>
      )}
      {...props}
    />,
  );
  // FlashList marks itself loaded a frame after its first layout. Let that frame pass inside act.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

beforeEach(() => {
  jest.mocked(FlashList).mockClear();
});

describe('masonryColumnWidth', () => {
  it('is 173 on a 390 screen, 16 from the edges and 12 apart', () => {
    expect(masonryColumnWidth(390)).toBe(173);
    expect(masonryColumnWidth(390, 20, 10)).toBe(170);
  });
});

// Guards the rule Masonry relies on against a FlashList upgrade: without optimizeItemArrangement,
// its masonry layout puts item i in column i % 2.
describe("FlashList's masonry placement", () => {
  interface LayoutManager {
    modifyLayout(info: { index: number; dimensions: { width: number; height: number } }[], count: number): void;
    getLayout(index: number): { x: number };
  }
  const { RVMasonryLayoutManagerImpl } = jest.requireActual<{
    RVMasonryLayoutManagerImpl: new (params: object) => LayoutManager;
  }>('@shopify/flash-list/dist/recyclerview/layout-managers/MasonryLayoutManager');

  function columnsOf(heights: number[], optimizeItemArrangement: boolean): string[] {
    const manager = new RVMasonryLayoutManagerImpl({
      windowSize: { width: 370, height: 800 },
      maxColumns: 2,
      horizontal: false,
      optimizeItemArrangement,
      overrideItemLayout: () => undefined,
      getItemType: () => 'tile',
    });
    manager.modifyLayout(
      heights.map((height, index) => ({ index, dimensions: { width: 185, height } })),
      heights.length,
    );
    return heights.map((_, index) => (manager.getLayout(index).x === 0 ? 'left' : 'right'));
  }

  // The four closet cards of S-22, in reading order. The left column is the taller after two.
  const CARDS = [294, 231, 254, 298];

  it('alternates left and right when it is not evening out the columns', () => {
    expect(columnsOf(CARDS, false)).toEqual(['left', 'right', 'left', 'right']);
  });

  it('puts each item under the shorter column when it is', () => {
    expect(columnsOf(CARDS, true)).toEqual(['left', 'right', 'right', 'left']);
  });
});

describe('Masonry', () => {
  it('renders every item with its index and the column width', async () => {
    await draw();
    const width = masonryColumnWidth(Dimensions.get('window').width);
    for (const [index, tile] of TILES.entries()) {
      expect(await screen.findByText(`${tile.id} ${index} ${width}`)).toBeTruthy();
    }
  });

  it('is a two-column FlashList masonry', async () => {
    await draw();
    expect(lastFlashListProps()).toMatchObject({ masonry: true, numColumns: 2 });
  });

  it('places item i in column i % 2 by default', async () => {
    await draw();
    expect(lastFlashListProps().optimizeItemArrangement).toBe(false);
    jest.mocked(FlashList).mockClear();
    await draw({ placement: 'parity' });
    expect(lastFlashListProps().optimizeItemArrangement).toBe(false);
  });

  it('places each item under the shorter column when asked', async () => {
    await draw({ placement: 'shortest' });
    expect(lastFlashListProps().optimizeItemArrangement).toBe(true);
  });

  it('spaces the columns with padding: half the gap round each item, the rest on the list', async () => {
    await draw({ rowGap: 20, contentContainerStyle: { paddingTop: 14 } });
    expect(StyleSheet.flatten(lastFlashListProps().contentContainerStyle as object)).toEqual({
      paddingTop: 14,
      paddingHorizontal: 10,
    });
    const cell = (await screen.findByText(/^a 0 /)).parent?.parent;
    expect(cell).toHaveStyle({ paddingHorizontal: 6, paddingBottom: 20 });
  });

  it('asks for more at the end of the list', async () => {
    const onEndReached = jest.fn();
    await draw({ onEndReached, onEndReachedThreshold: 0.5 });
    await fireEvent(screen.getByTestId('grid'), 'endReached');
    expect(onEndReached).toHaveBeenCalled();
    expect(lastFlashListProps().onEndReachedThreshold).toBe(0.5);
  });

  it('draws the header and footer around the items', async () => {
    await draw({ ListHeaderComponent: <Text>Liked Stuff</Text>, ListFooterComponent: <Text>Loading more</Text> });
    expect(await screen.findByText('Liked Stuff')).toBeTruthy();
    expect(screen.getByText('Loading more')).toBeTruthy();
    expect(screen.getByText(/^a 0 /)).toBeTruthy();
  });

  it('draws the empty state when there are no items', async () => {
    await draw({
      data: [],
      ListHeaderComponent: <Text>Liked Stuff</Text>,
      ListEmptyComponent: <Text>Nothing yet</Text>,
    });
    expect(await screen.findByText('Nothing yet')).toBeTruthy();
    expect(screen.getByText('Liked Stuff')).toBeTruthy();
    expect(screen.queryByText(/^a 0 /)).toBeNull();
  });
});
