import { Image } from 'expo-image';
import { useEffect } from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { dayLabel } from '../../../lib/dates';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, fontFamily, Icon, makeStyles, radii, ScreenHeader, Text, useColors } from '../../../ui';
import { useOrders, type OrderSummary } from '../api/orders';
import { StatusPill } from '../components/StatusPill';
import { cardLine, pieceCount } from '../domain/orderCard';

export interface OrderListScreenProps {
  /** Counts each time the screen comes into view; the list is asked for again then. */
  visit: number;
  onBack: () => void;
  onOpen: (orderId: string) => void;
  onStartSwiping: () => void;
}

const CHEVRON_DP = 20;
const NO_PHOTO_DP = 18;
/** The card's 1px line is drawn inside it, so each padding gives that pixel back. */
const CARD_BORDER_DP = 1;

/**
 * Your orders (S-35): newest first, each with its number and status, the first piece's photo, the
 * shop, how many pieces and the total, and when it was placed and how it is paid (or how it was
 * cancelled or returned). More load as the list is scrolled.
 *
 * Left out: the tab bar under the list. Your orders stays a page pushed from Profile, Help and
 * checkout. A cancelled order reads "Cancelled", as Core does not say who cancelled it.
 * Not in the design: the loading, empty and failed states.
 */
export function OrderListScreen({ visit, onBack, onOpen, onStartSwiping }: OrderListScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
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
          <Text variant="body" color="textSecondary" style={styles.centered}>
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
            <ActivityIndicator color={c.textTertiary} style={styles.more} testID="orders-more" />
          )
        }
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={t('orders.title')} titleVariant="headline" onBack={onBack} />
      <View style={styles.body}>{body()}</View>
    </SafeAreaView>
  );
}

function OrderCard({ order, onPress }: { order: OrderSummary; onPress: () => void }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const status = t(`orders.status.${order.status}`);
  const photo = order.items.find((item) => item.imageUrl)?.imageUrl ?? null;
  const line = cardLine(order);
  const day = dayLabel(line.at, new Date(), t('orders.today'));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('orders.open', { number: order.number, shop: order.vendor.name, status })}
      onPress={onPress}
      testID={`order-${order.id}`}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
    >
      <View style={styles.cardHead}>
        <Text variant="mono" color="textTertiary" numberOfLines={1} style={styles.number}>
          {order.number}
        </Text>
        <StatusPill status={order.status} testID={`order-${order.id}-status`} />
      </View>
      <View style={styles.row}>
        {photo ? (
          <Image source={{ uri: photo }} contentFit="cover" style={styles.photo} accessibilityIgnoresInvertColors />
        ) : (
          <View style={[styles.photo, styles.noPhoto]}>
            <Icon name="image" size={NO_PHOTO_DP} color="textTertiary" />
          </View>
        )}
        <View style={styles.text}>
          <Text variant="fine" color="textTertiary" numberOfLines={1} style={styles.shop}>
            {order.vendor.name}
          </Text>
          <Text numberOfLines={1} style={styles.summary}>
            {t('orders.pieces', { count: pieceCount(order.items), total: formatPaise(order.totalPaise) })}
          </Text>
          <Text variant="bodySmall" color="textTertiary" numberOfLines={1} style={styles.line}>
            {t(`orders.line.${line.key}`, { day, method: t(`orders.method.${order.paymentMethod}`) })}
          </Text>
        </View>
        <Icon name="chevR" size={CHEVRON_DP} testID={`order-${order.id}-chevron`} />
      </View>
    </Pressable>
  );
}

// As in S-35: the list starts at y72, 14 below the header; cards are 358 wide, 14 apart, at least 126
// high, padded 20 above the pill row, 16 each side and 18 below the photo. The number is 13 in
// Roboto Mono (typography.mono). The photo is 48 by 56 with 8 corners, 52 below the
// card's top; the text beside it is the shop 12/600, 2 below it the summary 17/600, then 1 below the
// date line 14/400, which fits the photo's 56.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flex: 1 },
  content: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  placeholder: {
    height: 126,
    marginTop: 14,
    marginHorizontal: 16,
    borderRadius: radii.md,
    backgroundColor: c.surface,
  },
  card: {
    minHeight: 126,
    gap: 10,
    paddingTop: 20 - CARD_BORDER_DP,
    paddingHorizontal: 16 - CARD_BORDER_DP,
    paddingBottom: 18 - CARD_BORDER_DP,
    borderRadius: radii.md,
    borderWidth: CARD_BORDER_DP,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  pressed: { opacity: 0.85 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  number: { flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photo: { width: 48, height: 56, borderRadius: radii.size, backgroundColor: c.surface },
  noPhoto: { alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0 },
  shop: { fontFamily: fontFamily.semibold, lineHeight: 15 },
  summary: { fontFamily: fontFamily.semibold, fontSize: 17, lineHeight: 20, marginTop: 2 },
  line: { lineHeight: 17, marginTop: 1 },
  more: { marginVertical: 16 },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
}));
