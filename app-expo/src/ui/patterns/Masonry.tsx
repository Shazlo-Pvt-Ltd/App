import { FlashList, type FlashListProps, type ListRenderItemInfo } from '@shopify/flash-list';
import { useCallback, useMemo, type ReactElement } from 'react';
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Where each item goes. 'parity': item i in column i % 2, left then right, whatever their heights.
 * 'shortest': each item under whichever column is shorter so far.
 */
export type MasonryPlacement = 'parity' | 'shortest';

/** Columns 12 apart and 16 in from the screen's edges, as in Liked (S-20) and the closets (S-22, S-24). */
const COLUMN_GAP_DP = 12;
const SIDE_PADDING_DP = 16;

/** The width of each column: 173 on a 390 screen with the defaults. */
export function masonryColumnWidth(
  screenWidth: number,
  sidePadding = SIDE_PADDING_DP,
  columnGap = COLUMN_GAP_DP,
): number {
  return (screenWidth - 2 * sidePadding - columnGap) / 2;
}

export interface MasonryItemInfo<T> {
  item: T;
  index: number;
  /** The width the item draws at. Heights come from the index, since Core has no photo sizes. */
  columnWidth: number;
}

export interface MasonryProps<T> {
  data: readonly T[];
  keyExtractor: (item: T, index: number) => string;
  /** Draws one item at a fixed height the caller works out from its index. */
  renderItem: (info: MasonryItemInfo<T>) => ReactElement | null;
  /** 'parity' by default. */
  placement?: MasonryPlacement;
  /** Between the two columns. */
  columnGap?: number;
  /** Between items in a column. */
  rowGap: number;
  /** Between the screen's edges and the columns. The header, footer and empty state are inset as much. */
  sidePadding?: number;
  onEndReached?: () => void;
  onEndReachedThreshold?: number;
  ListHeaderComponent?: FlashListProps<T>['ListHeaderComponent'];
  ListFooterComponent?: FlashListProps<T>['ListFooterComponent'];
  ListEmptyComponent?: FlashListProps<T>['ListEmptyComponent'];
  /** Its horizontal padding is the Masonry's own: set sidePadding instead. */
  contentContainerStyle?: StyleProp<ViewStyle>;
  refreshControl?: FlashListProps<T>['refreshControl'];
  /** Anything besides the items that changes how they draw, such as which are selected. */
  extraData?: unknown;
  testID?: string;
}

/**
 * Two staggered columns that recycle their items as they scroll (change 10: Liked, My Closets and a
 * closet). A thin wrapper over FlashList 2's masonry layout.
 *
 * The gaps are padding: each item has half the column gap on either side and the row gap below it,
 * and the list is padded by the side padding less half the column gap, so the outer columns line up
 * with the screen's 16 margin.
 */
export function Masonry<T>({
  data,
  keyExtractor,
  renderItem,
  placement = 'parity',
  columnGap = COLUMN_GAP_DP,
  rowGap,
  sidePadding = SIDE_PADDING_DP,
  onEndReached,
  onEndReachedThreshold,
  ListHeaderComponent,
  ListFooterComponent,
  ListEmptyComponent,
  contentContainerStyle,
  refreshControl,
  extraData,
  testID,
}: MasonryProps<T>) {
  const { width } = useWindowDimensions();
  const columnWidth = masonryColumnWidth(width, sidePadding, columnGap);
  const cellStyle = useMemo(() => ({ paddingHorizontal: columnGap / 2, paddingBottom: rowGap }), [columnGap, rowGap]);
  const edgeStyle = useMemo(() => ({ paddingHorizontal: columnGap / 2 }), [columnGap]);
  const containerStyle = useMemo(
    () => [contentContainerStyle, { paddingHorizontal: sidePadding - columnGap / 2 }],
    [contentContainerStyle, sidePadding, columnGap],
  );
  const renderCell = useCallback(
    ({ item, index }: ListRenderItemInfo<T>) => (
      <View style={cellStyle}>{renderItem({ item, index, columnWidth })}</View>
    ),
    [cellStyle, renderItem, columnWidth],
  );
  return (
    <FlashList
      masonry
      numColumns={2}
      // FlashList places items in turn, column after column, unless it is told to even out the
      // columns' heights (MasonryLayoutManager: placeItemSequentially).
      optimizeItemArrangement={placement === 'shortest'}
      data={data}
      keyExtractor={keyExtractor}
      renderItem={renderCell}
      extraData={extraData}
      onEndReached={onEndReached}
      onEndReachedThreshold={onEndReachedThreshold}
      ListHeaderComponent={ListHeaderComponent}
      ListHeaderComponentStyle={edgeStyle}
      ListFooterComponent={ListFooterComponent}
      ListFooterComponentStyle={edgeStyle}
      ListEmptyComponent={ListEmptyComponent}
      ListEmptyComponentStyle={edgeStyle}
      contentContainerStyle={containerStyle}
      refreshControl={refreshControl}
      testID={testID}
    />
  );
}
