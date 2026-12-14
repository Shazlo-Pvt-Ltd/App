import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { logger } from '../../../infrastructure/monitoring/logger';
import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { useLikedProducts, useLikeRemove } from '../api/liked';
import { LikedItem } from '../components/LikedItem';

export interface LikedScreenProps {
  /** Raised by the route each time the tab comes into view; the list is asked for again. */
  visit: number;
  /** Likes still on their way to Core (the swipe queue's open likes). */
  saving: number;
  /** Likes Core did not keep (skipped or refused) since the tab came into view. */
  notKept: number;
  onStartSwiping: () => void;
  onOpen: (productId: string) => void;
}

const EMPTY_ICON_DP = 38;
const NOTICE_MS = 3_000;

/**
 * Liked Stuff (design screens "Liked" and "LikedEmpty"). Only Core's `likedProducts` counts as
 * liked (architecture section 8); the cross takes a piece off the list with `likeRemove`.
 */
export function LikedScreen({ visit, saving, notKept, onStartSwiping, onOpen }: LikedScreenProps) {
  const { t } = useTranslation();
  const { state, refresh } = useLikedProducts();
  const remove = useLikeRemove();
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);

  // The first visit is the query's own first load.
  useEffect(() => {
    if (visit > 1) refresh();
  }, [visit, refresh]);

  // Fewer likes saving means Core has answered some: ask for the list again to show them.
  const lastSaving = useRef(saving);
  useEffect(() => {
    if (saving < lastSaving.current) refresh();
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

  function onRemove(productId: string): void {
    setRemoving((current) => new Set(current).add(productId));
    remove(productId)
      .catch((error: unknown) => {
        logger.warn('Like removal failed', { code: (error as { code?: string }).code ?? 'unknown' });
        setNotice(t('liked.removeFailed'));
      })
      .finally(() =>
        setRemoving((current) => {
          const next = new Set(current);
          next.delete(productId);
          return next;
        }),
      );
  }

  if (state.kind === 'ready' && state.products.length === 0 && saving === 0) {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <View style={styles.emptyHeader}>
          <Text variant="display" accessibilityRole="header">
            {t('liked.title')}
          </Text>
        </View>
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Ionicons name="heart-outline" size={EMPTY_ICON_DP} color={colors.textTertiary} />
          </View>
          <Text variant="title" style={styles.emptyTitle}>
            {t('liked.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.emptyBody}>
            {t('liked.emptyBody')}
          </Text>
          <View style={styles.emptyButton}>
            <Button label={t('liked.startSwiping')} size="compact" onPress={onStartSwiping} />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text variant="display" accessibilityRole="header">
          {t('liked.title')}
        </Text>
        {state.kind === 'ready' && state.products.length > 0 ? (
          <Text variant="body" color="textTertiary">
            {t(state.complete ? 'liked.count' : 'liked.countMore', { count: state.products.length })}
          </Text>
        ) : null}
      </View>
      {saving > 0 ? (
        <View style={styles.saving} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={colors.textTertiary} />
          <Text variant="caption" color="textTertiary">
            {t('liked.saving', { count: saving })}
          </Text>
        </View>
      ) : null}
      {state.kind === 'ready' ? (
        <FlatList
          // An odd last piece keeps its column's width: an empty cell fills the row.
          data={state.products.length % 2 ? [...state.products, null] : state.products}
          keyExtractor={(product) => product?.id ?? 'filler'}
          numColumns={2}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.grid}
          onEndReached={state.loadMore}
          testID="liked-list"
          onEndReachedThreshold={0.5}
          renderItem={({ item }) =>
            item ? (
              <LikedItem
                product={item}
                onOpen={() => onOpen(item.id)}
                onRemove={() => onRemove(item.id)}
                removing={removing.has(item.id)}
              />
            ) : (
              <View style={styles.filler} />
            )
          }
        />
      ) : state.kind === 'failed' ? (
        <View style={styles.message}>
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'liked.offline' : 'liked.loadFailed')}
          </Text>
          <Button label={t('liked.tryAgain')} variant="secondary" onPress={state.retry} />
        </View>
      ) : (
        <View style={[styles.grid, styles.row]} testID="liked-loading">
          {[0, 1].map((cell) => (
            <View key={cell} style={styles.placeholder} />
          ))}
        </View>
      )}
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="textOnBrand" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

// As in the screens: the header padded 22 20 8 with the count on its baseline; the grid padded
// 6 16 12, two columns 12 apart, rows 18 apart. Empty: an 88 circle, 24/700 title, 14 text.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: 22,
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  saving: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingBottom: 6 },
  grid: { paddingTop: 6, paddingHorizontal: 16, paddingBottom: 12, gap: 18 },
  row: { gap: 12 },
  filler: { flex: 1 },
  placeholder: { flex: 1, aspectRatio: 4 / 5, borderRadius: 14, backgroundColor: colors.cardPlaceholder },
  message: { flex: 1, justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  emptyHeader: { paddingTop: 24, paddingHorizontal: 16 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 32 },
  emptyIcon: {
    width: 88,
    height: 88,
    marginBottom: 6,
    borderRadius: 999,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 28.8, letterSpacing: -0.5, textAlign: 'center' },
  emptyBody: { maxWidth: 280, lineHeight: 19.6, textAlign: 'center' },
  emptyButton: { marginTop: 14 },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 32,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 17, 17, 0.86)',
  },
});
