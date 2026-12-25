import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { logger } from '../../../infrastructure/monitoring/logger';
import { useTranslation } from '../../../lib/i18n';
import {
  Button,
  Icon,
  makeStyles,
  Masonry,
  masonryColumnWidth,
  radii,
  Text,
  type CardProduct,
  type MasonryItemInfo,
  useColors,
} from '../../../ui';
import { useLikedProducts, useLikeRemove, type LikedProduct } from '../api/liked';
import { LikedItem, likedPhotoHeight } from '../components/LikedItem';

export interface LikedScreenProps {
  /** Raised by the route each time the tab comes into view; the list is asked for again. */
  visit: number;
  /** Likes still on their way to Core (the swipe queue's open likes). */
  saving: number;
  /** Likes Core did not keep (skipped or refused) since the tab came into view. */
  notKept: number;
  onStartSwiping: () => void;
  onOpen: (productId: string) => void;
  /**
   * A tile's Add to closet: the route opens Save to closet, or the Join sheet for a guest. Resolves,
   * once that is done, with what to tell the person, if anything.
   */
  onAddToCloset: (product: CardProduct) => Promise<string | null>;
  /**
   * A tile's Add to bag: the route adds the piece, asking for a size first when it has several, or
   * opens the Join sheet for a guest. Resolves with what to tell the person, if anything.
   */
  onAddToBag: (product: CardProduct) => Promise<string | null>;
  /** Try again was pressed: the route also starts the session again, if that is what failed. */
  onRetrySession: () => void;
}

/** S-20's grid: columns 12 apart and 16 from the edges, tiles 12 apart in a column. */
const COLUMN_GAP_DP = 12;
const SIDE_PADDING_DP = 16;
const ROW_GAP_DP = 12;
const HEART_DP = 32;
/** A loading tile is as tall as a tile with a one-line title: the photo and 132 below it. */
const PLACEHOLDER_BODY_DP = 132;
const NOTICE_MS = 3_000;

/**
 * Liked Stuff (S-20, and S-21 when empty). Only Core's `likedProducts` counts as liked (architecture
 * section 8); the cross takes a piece off the list with `likeRemove`. The pieces sit in two staggered
 * columns that recycle as they scroll (change 10), since the list grows a page at a time.
 */
export function LikedScreen({
  visit,
  saving,
  notKept,
  onStartSwiping,
  onOpen,
  onAddToCloset,
  onAddToBag,
  onRetrySession,
}: LikedScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const { width } = useWindowDimensions();
  const { state, refresh } = useLikedProducts();
  const remove = useLikeRemove();
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);

  // The first visit is the query's own first load.
  useEffect(() => {
    if (visit > 1) refresh();
  }, [visit, refresh]);

  // Fewer likes saving means Core has answered some: ask for the list again to show them. Until it
  // is back, an empty list does not mean nothing is liked.
  const [catchingUp, setCatchingUp] = useState(false);
  const lastSaving = useRef(saving);
  useEffect(() => {
    if (saving < lastSaving.current) {
      setCatchingUp(true);
      void refresh().then(() => setCatchingUp(false));
    }
    lastSaving.current = saving;
  }, [saving, refresh]);

  // A like Core did not keep is never shown as liked; say so once, quietly (section 12).
  const lastNotKept = useRef(notKept);
  useEffect(() => {
    if (notKept > lastNotKept.current) setNotice(t('liked.notKept', { count: notKept - lastNotKept.current }));
    lastNotKept.current = notKept;
  }, [notKept, t]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const onRemove = useCallback(
    (productId: string): void => {
      setRemoving((current) => new Set(current).add(productId));
      remove(productId)
        .catch((error: unknown) => {
          logger.warn('Like removal failed', { code: (error as { code?: string }).code ?? 'unknown' });
          setNotice(t('liked.removeFailed'));
        })
        .finally(() => setRemoving((current) => without(current, productId)));
    },
    [remove, t],
  );

  const addToCloset = useCallback(
    (product: CardProduct): void => {
      void onAddToCloset(product).then((message) => {
        if (message) setNotice(message);
      });
    },
    [onAddToCloset],
  );

  const addToBag = useCallback(
    (product: CardProduct): void => {
      setAdding((current) => new Set(current).add(product.id));
      void onAddToBag(product)
        .then((message) => {
          if (message) setNotice(message);
        })
        .finally(() => setAdding((current) => without(current, product.id)));
    },
    [onAddToBag],
  );

  // FlashList draws a tile again only when its item, renderItem or this changes.
  const tileStates = useMemo(() => ({ removing, adding }), [removing, adding]);

  const renderItem = useCallback(
    ({ item, index, columnWidth }: MasonryItemInfo<LikedProduct>) => (
      <LikedItem
        product={item}
        photoHeight={likedPhotoHeight(columnWidth, index)}
        onOpen={() => onOpen(item.id)}
        onRemove={() => onRemove(item.id)}
        removing={removing.has(item.id)}
        onAddToCloset={() => addToCloset(item)}
        onAddToBag={() => addToBag(item)}
        adding={adding.has(item.id)}
      />
    ),
    [onOpen, onRemove, removing, addToCloset, addToBag, adding],
  );

  if (state.kind === 'ready' && state.products.length === 0 && saving === 0 && !catchingUp) {
    return (
      <SafeAreaView style={styles.emptyRoot} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <Text variant="display" accessibilityRole="header">
            {t('liked.title')}
          </Text>
        </View>
        <View style={styles.empty}>
          <View style={styles.emptyCircle}>
            <Icon name="heart" size={HEART_DP} />
          </View>
          <Text variant="title" style={styles.emptyTitle}>
            {t('liked.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.emptyBody}>
            {t('liked.emptyBody')}
          </Text>
          <Button
            label={t('liked.startSwiping')}
            size="small"
            labelVariant="buttonSmall"
            hug
            onPress={onStartSwiping}
            style={styles.emptyButton}
          />
        </View>
      </SafeAreaView>
    );
  }

  const columnWidth = masonryColumnWidth(width, SIDE_PADDING_DP, COLUMN_GAP_DP);
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text variant="display" accessibilityRole="header" style={styles.title} numberOfLines={1}>
          {t('liked.title')}
        </Text>
        {state.kind === 'ready' && state.products.length > 0 ? (
          <Text variant="bodySmall" color="textTertiary" style={styles.count}>
            {t(state.complete ? 'liked.count' : 'liked.countMore', { count: state.products.length })}
          </Text>
        ) : null}
      </View>
      {saving > 0 ? (
        <View style={styles.saving} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={c.textTertiary} />
          <Text variant="caption" color="textTertiary">
            {t('liked.saving', { count: saving })}
          </Text>
        </View>
      ) : null}
      {state.kind === 'ready' ? (
        <View style={styles.list}>
          <Masonry
            data={state.products}
            keyExtractor={(product) => product.id}
            renderItem={renderItem}
            placement="parity"
            sidePadding={SIDE_PADDING_DP}
            columnGap={COLUMN_GAP_DP}
            rowGap={ROW_GAP_DP}
            contentContainerStyle={styles.grid}
            onEndReached={state.loadMore}
            onEndReachedThreshold={0.5}
            extraData={tileStates}
            testID="liked-list"
          />
        </View>
      ) : state.kind === 'failed' ? (
        <View style={styles.message}>
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'liked.offline' : 'liked.loadFailed')}
          </Text>
          <Button
            label={t('liked.tryAgain')}
            variant="secondary"
            onPress={() => {
              state.retry();
              onRetrySession();
            }}
          />
        </View>
      ) : (
        <View style={styles.loading} testID="liked-loading">
          {[0, 1].map((index) => (
            <View
              key={index}
              style={[
                styles.placeholder,
                { width: columnWidth, height: likedPhotoHeight(columnWidth, index) + PLACEHOLDER_BODY_DP },
              ]}
            />
          ))}
        </View>
      )}
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="toastText" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(id);
  return next;
}

// As in S-20: the page in surfaceSoft; 'Liked Stuff' at x20 y26 (30/700); the count right-aligned
// 20 from the edge at y40 (14/400); the grid 22 below the title. S-21, empty, is on white: an 88
// circle with a 32 heart, the title 18 below it (24/700, line 28.8), the text 9 below that (15/400,
// 270 wide), Start swiping 20 below (50 high, 15/600), the block centred under the header. In dark
// (change 4) both pages are Ink; the toast keeps its own pair (toast, toastText).
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surfaceSoft },
  emptyRoot: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: 26, paddingHorizontal: 20, gap: 12 },
  title: { flexShrink: 1 },
  count: { marginLeft: 'auto', marginTop: 14, lineHeight: 17 },
  saving: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 12, paddingHorizontal: 20 },
  list: { flex: 1 },
  grid: { paddingTop: 22, paddingBottom: 12 },
  loading: {
    flexDirection: 'row',
    gap: COLUMN_GAP_DP,
    paddingTop: 22,
    paddingHorizontal: SIDE_PADDING_DP,
    alignItems: 'flex-start',
  },
  placeholder: { borderRadius: radii.card, backgroundColor: c.cardPlaceholder },
  message: { flex: 1, justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  emptyCircle: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { marginTop: 18, lineHeight: 28.8, letterSpacing: 0, textAlign: 'center' },
  emptyBody: { marginTop: 9, maxWidth: 270, textAlign: 'center' },
  emptyButton: { marginTop: 20 },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 32,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: c.toast,
  },
}));
