import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import type { ComponentProps } from 'react';
import { useEffect } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { dayLabel } from '../../../lib/dates';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { useOrders, type OrderSummary } from '../api/orders';
import { cardLine, pieceCount, pillLook, type PillLook } from '../domain/orderCard';

export interface OrderListScreenProps {
  /** Counts each time the screen comes into view; the list is asked for again then. */
  visit: number;
  onBack: () => void;
  onOpen: (orderId: string) => void;
  onStartSwiping: () => void;
}

const BACK_ICON_DP = 24;
const PILL_ICON_DP = 14;
const CHEVRON_DP = 20;
const NO_PHOTO_DP = 18;

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The design's pill for each look: its icon and colours. */
const PILLS: Record<PillLook, { icon: IconName; background: string; color: string }> = {
  waiting: { icon: 'time-outline', background: colors.surface, color: colors.textPrimary },
  onTheWay: { icon: 'cube-outline', background: colors.brandSoft, color: colors.shippedText },
  delivered: { icon: 'checkmark', background: colors.brandSoft, color: colors.brandDeep },
  returned: { icon: 'return-up-back-outline', background: colors.returnSoft, color: colors.returnText },
  cancelled: { icon: 'close', background: colors.surface, color: colors.textSecondary },
};

/**
 * Your orders (design screen "Orders"): newest first, each with its number and status, the first
 * piece's photo, the shop, how many pieces and the total, and when it was placed and how it is
 * paid (or how it was cancelled or returned). More load as the list is scrolled.
 *
 * Not in the design: the loading, empty and failed states.
 */
export function OrderListScreen({ visit, onBack, onOpen, onStartSwiping }: OrderListScreenProps) {
  const { t } = useTranslation();
  const { state, refresh } = useOrders();

  // Asked for again each time the screen comes into view; the first visit is the query's own load.
  useEffect(() => {
    if (visit > 1) refresh();
  }, [visit, refresh]);

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="orders-loading" />;
    if (state.kind === 'failed') {
      return (
        <View style={styles.message}>
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'orders.offline' : 'orders.loadFailed')}
          </Text>
          <Button label={t('orders.tryAgain')} variant="secondary" onPress={state.retry} />
        </View>
      );
    }
    if (state.orders.length === 0) {
      return (
        <View style={styles.message}>
          <Text variant="title" style={styles.centered}>
            {t('orders.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('orders.emptyBody')}
          </Text>
          <Button label={t('orders.startSwiping')} onPress={onStartSwiping} />
        </View>
      );
    }
    return (
      <FlatList
        testID="orders-list"
        data={state.orders}
        keyExtractor={(order) => order.id}
        renderItem={({ item }) => <OrderCard order={item} onPress={() => onOpen(item.id)} />}
        contentContainerStyle={styles.content}
        onEndReached={state.loadMore}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          state.complete ? undefined : (
            <ActivityIndicator color={colors.textTertiary} style={styles.more} testID="orders-more" />
          )
        }
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('orders.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <NativeText style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {t('orders.title')}
        </NativeText>
      </View>
      <View style={styles.body}>{body()}</View>
    </SafeAreaView>
  );
}

function OrderCard({ order, onPress }: { order: OrderSummary; onPress: () => void }) {
  const { t } = useTranslation();
  const pill = PILLS[pillLook(order.status)];
  const status = t(`orders.status.${order.status}`);
  const photo = order.items.find((item) => item.imageUrl)?.imageUrl ?? null;
  const line = cardLine(order);
  const day = dayLabel(line.at, new Date(), t('orders.today'));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('orders.open', { number: order.number, shop: order.vendor.name, status })}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
    >
      <View style={styles.cardHead}>
        <NativeText style={styles.number}>{order.number}</NativeText>
        <View style={[styles.pill, { backgroundColor: pill.background }]}>
          <Ionicons name={pill.icon} size={PILL_ICON_DP} color={pill.color} />
          <NativeText style={[styles.pillText, { color: pill.color }]}>{status}</NativeText>
        </View>
      </View>
      <View style={styles.row}>
        {photo ? (
          <Image source={{ uri: photo }} contentFit="cover" style={styles.photo} accessibilityIgnoresInvertColors />
        ) : (
          <View style={[styles.photo, styles.noPhoto]}>
            <Ionicons name="image-outline" size={NO_PHOTO_DP} color={colors.textTertiary} />
          </View>
        )}
        <View style={styles.text}>
          <NativeText style={styles.shop}>{order.vendor.name}</NativeText>
          <NativeText style={styles.summary}>
            {t('orders.pieces', { count: pieceCount(order.items), total: formatPaise(order.totalPaise) })}
          </NativeText>
          <NativeText style={styles.line}>
            {t(`orders.line.${line.key}`, { day, method: t(`orders.method.${order.paymentMethod}`) })}
          </NativeText>
        </View>
        <Ionicons name="chevron-forward" size={CHEVRON_DP} color={colors.textTertiary} />
      </View>
    </Pressable>
  );
}

// As in the screen: the header padded 12 16 0 4 with a 48 back button and the title at 30/700; the
// list padded 12 16 16, cards 10 apart, each padded 16 with 12 corners and a 1dp line; the number
// 12 in monospace (JetBrains Mono is not bundled); photos 48 by 64 with 12 corners.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12, paddingRight: 16, paddingLeft: 4 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: {
    flex: 1,
    color: colors.textPrimary,
    fontFamily: fontFamily.bold,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.6,
  },
  body: { flex: 1 },
  content: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  placeholder: { height: 132, margin: 16, borderRadius: 12, backgroundColor: colors.surface },
  card: { gap: 10, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  pressed: { opacity: 0.85 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  number: { color: colors.textSecondary, fontFamily: 'monospace', fontSize: 12 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingLeft: 8,
    paddingRight: 10,
    borderRadius: 999,
  },
  pillText: { fontFamily: fontFamily.semibold, fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photo: { width: 48, height: 64, borderRadius: 12, backgroundColor: colors.surface },
  noPhoto: { alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0, gap: 2 },
  shop: { color: colors.textTertiary, fontFamily: fontFamily.bold, fontSize: 11, letterSpacing: 0.2 },
  summary: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  line: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  more: { marginVertical: 16 },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
});
