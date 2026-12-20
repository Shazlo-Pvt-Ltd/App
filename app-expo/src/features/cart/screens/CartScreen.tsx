import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { useBag, useBagChanges, type BagLine } from '../api/bag';
import { BagItem } from '../components/BagItem';

export interface CartScreenProps {
  /** Raised by the route each time the tab comes into view; the bag is asked for again. */
  visit: number;
  onCheckout: () => void;
  onStartSwiping: () => void;
  /** Opens a bag line's own card. */
  onOpen: (lineId: string) => void;
  /** Opens Save to closet for the line's piece (the closets feature's, given by the route). */
  onMoveToCloset?: (line: BagLine) => Promise<{ saved: boolean; count: number; name: string | null }>;
}

const NOTICE_MS = 3_000;
const BANNER_ICON_DP = 20;
const EMPTY_ICON_DP = 38;

/**
 * My Bag (design screens "Bag" and "BagStock"). A quantity change or a removal shows at once and
 * is undone, with the reason, if Core refuses (architecture section 8). The subtotal is Core's own
 * figure; while a change is on its way it is shown dimmed, because it is not up to date yet.
 */
export function CartScreen({ visit, onCheckout, onStartSwiping, onOpen, onMoveToCloset }: CartScreenProps) {
  const { t } = useTranslation();
  const { state, refresh } = useBag();
  const changes = useBagChanges();
  const [pendingQuantity, setPendingQuantity] = useState<ReadonlyMap<string, number>>(new Map());
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  /** The latest change asked for each line: only its answer clears what the screen shows. */
  const latest = useRef(new Map<string, number>());

  // The first visit is the query's own first load.
  useEffect(() => {
    if (visit > 1) refresh();
  }, [visit, refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function failed(error: unknown): void {
    const offline = (error as Partial<AppError> | null)?.kind === 'network';
    setNotice(t(offline ? 'bag.changeOffline' : 'bag.changeFailed'));
  }

  function onQuantity(line: BagLine, quantity: number): void {
    const ask = (latest.current.get(line.id) ?? 0) + 1;
    latest.current.set(line.id, ask);
    setPendingQuantity((current) => new Map(current).set(line.id, quantity));
    const settle = () => {
      if (latest.current.get(line.id) !== ask) return;
      setPendingQuantity((current) => {
        const next = new Map(current);
        next.delete(line.id);
        return next;
      });
    };
    changes.setQuantity(line.id, quantity).then(settle, (error: unknown) => {
      settle();
      failed(error);
    });
  }

  function onRemove(line: BagLine): void {
    setRemoving((current) => new Set(current).add(line.id));
    const settle = () =>
      setRemoving((current) => {
        const next = new Set(current);
        next.delete(line.id);
        return next;
      });
    changes.remove(line.id).then(settle, (error: unknown) => {
      settle();
      failed(error);
    });
  }

  /** Saved to a closet first; only then out of the bag (a removal Core refuses is put back). */
  function onMove(line: BagLine): void {
    void onMoveToCloset?.(line).then((result) => {
      if (!result.saved) return;
      onRemove(line);
      setNotice(
        result.name ? t('bag.moved', { count: 1, name: result.name }) : t('bag.moved', { count: result.count }),
      );
    });
  }

  if (state.kind !== 'ready') {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <Header title={t('bag.title')} />
        {state.kind === 'failed' ? (
          <View style={styles.message}>
            <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
              {t(state.offline ? 'bag.offline' : 'bag.loadFailed')}
            </Text>
            <Button label={t('bag.tryAgain')} variant="secondary" onPress={state.retry} />
          </View>
        ) : (
          <View style={styles.list} testID="bag-loading">
            <View style={styles.placeholder} />
          </View>
        )}
      </SafeAreaView>
    );
  }

  const lines = state.bag.lines.filter((line) => !removing.has(line.id));
  const quantityOf = (line: BagLine) => pendingQuantity.get(line.id) ?? line.quantity;
  const count = lines.reduce((total, line) => total + quantityOf(line), 0);
  const soldOut = lines.filter((line) => line.variant.inStock === false).length;
  const updating = pendingQuantity.size > 0 || removing.size > 0;

  if (lines.length === 0) {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <Header title={t('bag.title')} />
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Ionicons name="bag-outline" size={EMPTY_ICON_DP} color={colors.textTertiary} />
          </View>
          <Text variant="title" style={styles.emptyTitle}>
            {t('bag.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.emptyBody}>
            {t('bag.emptyBody')}
          </Text>
          <View style={styles.emptyButton}>
            <Button label={t('bag.startSwiping')} size="compact" onPress={onStartSwiping} />
          </View>
        </View>
        <Notice text={notice} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <Header title={t('bag.title')} count={t('bag.count', { count })} />
      {soldOut > 0 ? (
        <View style={styles.banner} accessibilityRole="alert">
          <Ionicons name="alert-circle-outline" size={BANNER_ICON_DP} color={colors.soldOutText} />
          <View style={styles.bannerText}>
            <NativeText style={styles.bannerTitle}>{t('bag.soldOutTitle', { count: soldOut })}</NativeText>
            <NativeText style={styles.bannerBody}>{t('bag.soldOutBody', { count: soldOut })}</NativeText>
          </View>
        </View>
      ) : null}
      <FlatList
        data={lines}
        keyExtractor={(line) => line.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <BagItem
            line={item}
            quantity={quantityOf(item)}
            onQuantity={(quantity) => onQuantity(item, quantity)}
            onRemove={() => onRemove(item)}
            onOpen={() => onOpen(item.id)}
            onMove={onMoveToCloset ? () => onMove(item) : undefined}
          />
        )}
      />
      <View style={styles.footer}>
        <View style={styles.subtotalRow}>
          <NativeText style={styles.subtotalLabel}>{t('bag.subtotal')}</NativeText>
          <NativeText
            style={[styles.subtotal, updating ? styles.subtotalUpdating : null]}
            accessibilityState={{ busy: updating }}
          >
            {formatPaise(state.bag.subtotalPaise)}
          </NativeText>
        </View>
        {soldOut > 0 ? (
          <View style={styles.blocked} accessibilityRole="text" accessibilityLiveRegion="polite">
            <NativeText style={styles.blockedText}>{t('bag.blockedSoldOut', { count: soldOut })}</NativeText>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={onCheckout}
            style={({ pressed }) => [styles.checkout, pressed ? styles.pressed : null]}
          >
            <NativeText style={styles.checkoutText}>{t('bag.checkout')}</NativeText>
          </Pressable>
        )}
      </View>
      <Notice text={notice} />
    </SafeAreaView>
  );
}

function Header({ title, count }: { title: string; count?: string }) {
  return (
    <View style={styles.header}>
      <Text variant="display" accessibilityRole="header">
        {title}
      </Text>
      {count ? (
        <Text variant="body" color="textTertiary">
          {count}
        </Text>
      ) : null}
    </View>
  );
}

function Notice({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
      <Text variant="caption" color="textOnBrand" style={styles.centered}>
        {text}
      </Text>
    </View>
  );
}

// As in the screens: on #F5F5F7, the header padded 20 20 6; the list padded 6 12 8 with 8 between
// cards; the sold-out banner with 14 corners, margin 2 12 6, padded 12 14; the footer padded
// 10 20 12 with the subtotal at 15 and the checkout bar 54 high with 14 corners.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surfaceSoft },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: 6,
  },
  list: { paddingTop: 6, paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  placeholder: { height: 163, borderRadius: 18, backgroundColor: colors.background },
  banner: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
    marginHorizontal: 12,
    marginBottom: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: colors.soldOutSoft,
  },
  bannerText: { flex: 1, gap: 2 },
  bannerTitle: { color: colors.soldOutTextDeep, fontFamily: fontFamily.bold, fontSize: 14 },
  bannerBody: { color: colors.soldOutTextDeep, fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18.2 },
  footer: { paddingTop: 10, paddingHorizontal: 20, paddingBottom: 12, gap: 10, backgroundColor: colors.surfaceSoft },
  subtotalRow: { flexDirection: 'row', justifyContent: 'space-between' },
  subtotalLabel: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 15 },
  subtotal: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  subtotalUpdating: { opacity: 0.4 },
  checkout: {
    minHeight: 54,
    borderRadius: 14,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.85 },
  checkoutText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 16 },
  blocked: {
    minHeight: 54,
    borderRadius: 14,
    backgroundColor: colors.blockedFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  blockedText: { color: colors.textSecondary, fontFamily: fontFamily.semibold, fontSize: 15, textAlign: 'center' },
  message: { flex: 1, justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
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
