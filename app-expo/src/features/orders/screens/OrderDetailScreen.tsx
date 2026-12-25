import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { deliveryLine } from '../../../lib/address';
import { dayLabel } from '../../../lib/dates';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, fontFamily, Icon, makeStyles, radii, ScreenHeader, Text } from '../../../ui';
import { useOrder, useOrderCancel, type OrderDetail } from '../api/order';
import { StatusPill } from '../components/StatusPill';
import { cancellable, lastDone, payment, pieceCount, timeline } from '../domain/orderCard';
import { canReturn, returnInfo } from '../domain/returns';

export interface OrderDetailScreenProps {
  orderId: string;
  onBack: () => void;
  onHelp: () => void;
  /** Opens Return items (S-37). Without it, a delivered order offers no return. */
  onReturn?: () => void;
}

const NO_PHOTO_DP = 18;
const PIN_DP = 18;
const NOTICE_MS = 3_000;
/** The cards' 1px line is drawn inside them, so each padding gives that pixel back. */
const CARD_BORDER_DP = 1;
/** A timeline row is one 20-high line, and rows are 37 apart. */
const STEP_DP = 20;
const STEP_GAP_DP = 17;
const DOT_DP = 12;
const LINE_DP = 2;
/** The help link is 44 high, as drawn; the slop makes its touch target 48. */
const HELP_SLOP = { top: 2, bottom: 2 };

/**
 * Order details (S-36): the number and status, the timeline with its dates, each piece with its size,
 * quantity and price, the total and how it is paid, where it goes, Return items once delivered, and
 * Get help. The address is the order's own copy, so editing a saved address does not change it.
 *
 * Added: Cancel order while the shop has not sent it (P4 gate), asking first, in Return items' place.
 * Return items shows only while the order is delivered: after a return is asked for, approved or
 * refunded there is no second one. Until Core says which pieces can go back (core-asks P1 #3), it
 * shows on every delivered order, and each piece's return line ("Returnable until 21 Nov") stays
 * empty.
 */
export function OrderDetailScreen({ orderId, onBack, onHelp, onReturn }: OrderDetailScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const { state, refresh } = useOrder(orderId);
  const cancelOrder = useOrderCancel();
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function cancel(order: OrderDetail): void {
    setCancelling(true);
    cancelOrder(order.id)
      .then(
        () => setNotice(t('orderDetail.cancelled')),
        async (error: AppError) => {
          if (error.kind === 'core') {
            setNotice(t(error.code === 'not_cancellable' ? 'orderDetail.notCancellable' : 'orderDetail.cancelFailed'));
          } else {
            setNotice(t('orderDetail.cancelUnknown'));
          }
          // The shop may have moved it, or the cancel may have gone through: show how it stands.
          await refresh();
        },
      )
      .finally(() => setCancelling(false));
  }

  function confirmCancel(order: OrderDetail): void {
    Alert.alert(t('orderDetail.cancelTitle'), t('orderDetail.cancelBody', { shop: order.vendor.name }), [
      { text: t('orderDetail.keep'), style: 'cancel' },
      { text: t('orderDetail.cancel'), style: 'destructive', onPress: () => cancel(order) },
    ]);
  }

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="order-loading" />;
    if (state.kind === 'gone') return <Message text={t('orderDetail.gone')} />;
    if (state.kind === 'failed') {
      return (
        <Message text={t(state.offline ? 'orderDetail.offline' : 'orderDetail.loadFailed')}>
          <Button label={t('orderDetail.tryAgain')} variant="secondary" onPress={state.retry} />
        </Message>
      );
    }
    return <Details order={state.order} />;
  }

  const order = state.kind === 'ready' ? state.order : null;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={t('orderDetail.title')} titleVariant="headlineSmall" onBack={onBack} />
      <View style={styles.body}>{body()}</View>
      {order ? (
        <View style={styles.footer}>
          {cancellable(order.status) ? (
            <Button
              label={t('orderDetail.cancel')}
              variant="secondary"
              size="medium"
              busy={cancelling}
              disabled={cancelling}
              onPress={() => confirmCancel(order)}
            />
          ) : null}
          {onReturn && canReturn(order.status) ? (
            <Button
              label={t('orderDetail.returnItems')}
              variant="secondary"
              size="medium"
              icon="returns"
              onPress={onReturn}
            />
          ) : null}
          <Pressable accessibilityRole="button" onPress={onHelp} hitSlop={HELP_SLOP} style={styles.help}>
            <Text variant="buttonSmall" style={styles.centered}>
              {t('orderDetail.help')}
            </Text>
          </Pressable>
        </View>
      ) : null}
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

function Details({ order }: { order: OrderDetail }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const steps = timeline(order.status, order.history);
  const lineEnd = lastDone(steps);
  const now = new Date();
  const paid = payment(order.status);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.topRow}>
        <Text variant="mono" color="textTertiary" numberOfLines={1} style={styles.number}>
          {order.number}
        </Text>
        <StatusPill status={order.status} testID="order-status" />
      </View>

      <View style={[styles.card, styles.timeline]} testID="order-timeline">
        {steps.map((step, index) => {
          const done = step.at !== null;
          const last = index === steps.length - 1;
          return (
            <View key={`${step.status}-${index}`} style={[styles.step, last ? null : styles.stepGap]}>
              {/* Brand (navy, amber in dark) from the first dot to the last one done; drawn first, so the dots sit on it. */}
              {index < lineEnd ? <View style={styles.line} testID={`order-step-line-${index}`} /> : null}
              <View style={styles.rail}>
                <View style={[styles.dot, done ? styles.dotDone : null]} testID={`order-step-dot-${index}`} />
              </View>
              <Text variant="strong" color={done ? 'textPrimary' : 'textSecondary'} style={styles.stepLabel}>
                {t(`orders.status.${step.status}`)}
              </Text>
              {step.at ? (
                <Text variant="bodySmall" color="textTertiary" style={styles.stepDate}>
                  {dayLabel(step.at, now, t('orders.today'))}
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>

      <View style={[styles.card, styles.items]} testID="order-items">
        <Text variant="fine" color="textTertiary" style={styles.itemsHead}>
          {t('orderDetail.items', { shop: order.vendor.name, count: pieceCount(order.items) })}
        </Text>
        <View style={styles.itemList}>
          {order.items.map((item) => (
            <View key={item.id} style={styles.item}>
              {item.imageUrl ? (
                <Image source={{ uri: item.imageUrl }} contentFit="cover" style={styles.photo} />
              ) : (
                <View style={[styles.photo, styles.noPhoto]}>
                  <Icon name="image" size={NO_PHOTO_DP} color="textTertiary" />
                </View>
              )}
              <View style={styles.itemText}>
                <Text variant="strong" numberOfLines={2}>
                  {item.title}
                </Text>
                <Text variant="caption" color="textTertiary" style={styles.itemQuantity}>
                  {item.size
                    ? t('orderDetail.quantity', { size: item.size, quantity: item.quantity })
                    : t('orderDetail.quantityNoSize', { quantity: item.quantity })}
                </Text>
                <ReturnLine item={item} />
              </View>
              <Text variant="strong" style={styles.itemPrice}>
                {formatPaise(item.unitPricePaise * item.quantity)}
              </Text>
            </View>
          ))}
        </View>
        <View style={styles.payRow}>
          <Text variant="body" color="textSecondary" style={styles.payText}>
            {paid === 'none' ? t('orderDetail.pay.none') : t(`orderDetail.pay.${paid}.${order.paymentMethod}`)}
          </Text>
          <Text style={styles.total}>{formatPaise(order.totalPaise)}</Text>
        </View>
      </View>

      {order.deliveryAddress ? (
        <View style={styles.address} testID="order-address">
          <Icon name="pin" size={PIN_DP} />
          <View style={styles.addressText}>
            <Text variant="strong">{order.deliveryAddress.recipientName}</Text>
            <Text variant="body" color="textSecondary" style={styles.addressLine}>
              {deliveryLine(order.deliveryAddress)}
            </Text>
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

/**
 * "Returnable until 21 Nov" in navy (paper in dark), or "No returns on this item" in grey, 2 under
 * the quantity. Nothing until Core sends each piece's return fields (core-asks P1 #3). Exported for
 * its tests only: no order Core sends today can draw it.
 */
export function ReturnLine({ item }: { item: OrderDetail['items'][number] }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const info = returnInfo(item);
  if (info === null) return null;
  if (!info.returnable) {
    return (
      <Text variant="caption" color="textTertiary" style={styles.returnLine}>
        {t('orderDetail.noReturns')}
      </Text>
    );
  }
  if (info.until === null) return null;
  return (
    <Text variant="caption" color="textBrand" style={styles.returnLine}>
      {t('orderDetail.returnableUntil', { date: dayLabel(info.until, new Date(), t('returns.today')) })}
    </Text>
  );
}

function Message({ text, children }: { text: string; children?: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.message}>
      <Text variant="body" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {children}
    </View>
  );
}

// As in S-36, from the top of the safe area: the number row at y76, 18 below the header; the timeline
// card 10 below it at y108 and the items card 14 below that. Both cards are 358 wide with 12 corners
// and a 1px line. Timeline: dots 12 across at x+18, their centres 30 below the card's top and 37
// apart, labels 15/600 10 after the dot, dates 14/400 16 from the right, and 21 below the last centre.
// Items: the header 12/600 20 from the top, pieces 22 below it and 72 apart (48 by 64 photos, 8
// corners, text 4 below the photo's top), then 18 below the last photo the pay line 15/400 and the
// total 20/700 on one baseline, 22 above the card's bottom. The address has no card: 18 under the
// items card, an 18 pin at x16 and, 12 after it, the name 15/600 and 4 below it the line 15/400. The
// footer has no line: the help link is 15/600, 44 high, 23 above the bottom, and Return items (52,
// outlined, with an 18 rotate-left icon) sits 11 above it. Cancel order takes the same place while the
// order can still be cancelled.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flex: 1 },
  content: { paddingTop: 18, paddingHorizontal: 16, paddingBottom: 16 },
  placeholder: {
    height: 162,
    marginTop: 50,
    marginHorizontal: 16,
    borderRadius: radii.md,
    backgroundColor: c.surface,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  number: { flexShrink: 1 },
  card: {
    paddingHorizontal: 16 - CARD_BORDER_DP,
    borderRadius: radii.md,
    borderWidth: CARD_BORDER_DP,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  timeline: {
    marginTop: 10,
    paddingTop: 30 - STEP_DP / 2 - CARD_BORDER_DP,
    paddingBottom: 21 - STEP_DP / 2 - CARD_BORDER_DP,
    paddingLeft: 18 - CARD_BORDER_DP,
  },
  step: { flexDirection: 'row', alignItems: 'flex-start' },
  stepGap: { paddingBottom: STEP_GAP_DP },
  rail: { width: DOT_DP, height: STEP_DP, justifyContent: 'center' },
  dot: {
    width: DOT_DP,
    height: DOT_DP,
    borderRadius: DOT_DP / 2,
    borderWidth: 2,
    borderColor: c.borderControl,
    backgroundColor: c.card,
  },
  dotDone: { borderWidth: 0, backgroundColor: c.brand },
  // From this dot's centre to the next one's, which sits half a row into the next row.
  line: {
    position: 'absolute',
    left: (DOT_DP - LINE_DP) / 2,
    top: STEP_DP / 2,
    bottom: -STEP_DP / 2,
    width: LINE_DP,
    backgroundColor: c.brand,
  },
  stepLabel: { flex: 1, minWidth: 0, marginLeft: 10 },
  stepDate: { lineHeight: STEP_DP, marginLeft: 8 },
  items: { marginTop: 14, paddingTop: 20 - CARD_BORDER_DP, paddingBottom: 22 - CARD_BORDER_DP },
  itemsHead: { fontFamily: fontFamily.semibold },
  itemList: { marginTop: 6, gap: 8 },
  item: { flexDirection: 'row', alignItems: 'flex-start', minHeight: 64, gap: 12 },
  photo: { width: 48, height: 64, borderRadius: radii.size, backgroundColor: c.surface },
  noPhoto: { alignItems: 'center', justifyContent: 'center' },
  itemText: { flex: 1, minWidth: 0, paddingTop: 4 },
  itemQuantity: { marginTop: 3 },
  returnLine: { marginTop: 2 },
  itemPrice: { alignSelf: 'center' },
  payRow: { flexDirection: 'row', alignItems: 'baseline', gap: 12, marginTop: 18 },
  payText: { flex: 1, minWidth: 0 },
  total: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 24 },
  address: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 18 },
  addressText: { flex: 1, minWidth: 0 },
  addressLine: { marginTop: 4 },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: { gap: 11, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 23 },
  help: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 120,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: c.toast,
  },
}));
