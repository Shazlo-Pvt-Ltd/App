import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { dayLabel } from '../../../lib/dates';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { useOrder, useOrderCancel, type OrderDetail } from '../api/order';
import { StatusPill } from '../components/StatusPill';
import { cancellable, payment, pieceCount, timeline } from '../domain/orderCard';

export interface OrderDetailScreenProps {
  orderId: string;
  onBack: () => void;
  onHelp: () => void;
}

const BACK_ICON_DP = 24;
const NO_PHOTO_DP = 18;
const NOTICE_MS = 3_000;

/**
 * Order details (design screen "OrderDetail"): the number and status, the timeline with its
 * dates, each piece with its size, quantity and price, the total and how it is paid, and Get help.
 *
 * Added: Cancel order while the shop has not sent it (P4 gate), asking first.
 * Left out: the MRP, "You saved" and each piece's return line (Core's order has none of them),
 * the delivery address (Core's order does not carry it), and Return items (returns come in P6).
 */
export function OrderDetailScreen({ orderId, onBack, onHelp }: OrderDetailScreenProps) {
  const { t } = useTranslation();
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
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('orderDetail.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {t('orderDetail.title')}
        </Text>
      </View>
      <View style={styles.body}>{body()}</View>
      {order ? (
        <View style={styles.footer}>
          {cancellable(order.status) ? (
            <Button
              label={t('orderDetail.cancel')}
              variant="secondary"
              busy={cancelling}
              disabled={cancelling}
              onPress={() => confirmCancel(order)}
            />
          ) : null}
          <Pressable accessibilityRole="button" onPress={onHelp} style={styles.help}>
            <NativeText style={styles.helpText}>{t('orderDetail.help')}</NativeText>
          </Pressable>
        </View>
      ) : null}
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

function Details({ order }: { order: OrderDetail }) {
  const { t } = useTranslation();
  const steps = timeline(order.status, order.history);
  const now = new Date();
  const paid = payment(order.status);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.topRow}>
        <NativeText style={styles.number}>{order.number}</NativeText>
        <StatusPill status={order.status} />
      </View>

      <View style={styles.card}>
        {steps.map((step, index) => {
          const done = step.at !== null;
          const last = index === steps.length - 1;
          // The line below a step is navy when the next step is done too.
          const nextDone = !last && steps[index + 1]?.at !== null;
          return (
            <View key={`${step.status}-${index}`} style={styles.step}>
              <View style={styles.rail}>
                <View style={[styles.dot, done ? styles.dotDone : null]} />
                {last ? null : <View style={[styles.line, nextDone ? styles.lineDone : null]} />}
              </View>
              <View style={[styles.stepRow, last ? null : styles.stepGap]}>
                <NativeText style={[styles.stepLabel, done ? null : styles.stepLater]}>
                  {t(`orders.status.${step.status}`)}
                </NativeText>
                {step.at ? (
                  <NativeText style={styles.stepDate}>{dayLabel(step.at, now, t('orders.today'))}</NativeText>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>

      <View style={styles.card}>
        <NativeText style={styles.itemsHead}>
          {t('orderDetail.items', { shop: order.vendor.name, count: pieceCount(order.items) })}
        </NativeText>
        {order.items.map((item) => (
          <View key={item.id} style={styles.item}>
            {item.imageUrl ? (
              <Image source={{ uri: item.imageUrl }} contentFit="cover" style={styles.photo} />
            ) : (
              <View style={[styles.photo, styles.noPhoto]}>
                <Ionicons name="image-outline" size={NO_PHOTO_DP} color={colors.textTertiary} />
              </View>
            )}
            <View style={styles.itemText}>
              <NativeText style={styles.itemTitle}>{item.title}</NativeText>
              <NativeText style={styles.itemQuantity}>
                {item.size
                  ? t('orderDetail.quantity', { size: item.size, quantity: item.quantity })
                  : t('orderDetail.quantityNoSize', { quantity: item.quantity })}
              </NativeText>
            </View>
            <NativeText style={styles.itemPrice}>{formatPaise(item.unitPricePaise * item.quantity)}</NativeText>
          </View>
        ))}
        <View style={styles.divider} />
        <View style={styles.totalRow}>
          <NativeText style={styles.payText}>
            {paid === 'none' ? t('orderDetail.pay.none') : t(`orderDetail.pay.${paid}.${order.paymentMethod}`)}
          </NativeText>
          <NativeText style={styles.total}>{formatPaise(order.totalPaise)}</NativeText>
        </View>
      </View>
    </ScrollView>
  );
}

function Message({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <View style={styles.message}>
      <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {children}
    </View>
  );
}

// As in the screen: the header padded 12 8 0 4, the title 24/600; content padded 12 16 16, 14
// apart; cards padded 16 with 12 corners and a 1dp line; the timeline's dots 12 across, navy when
// done, joined by a 2dp line; pieces with 48 by 64 photos; the total 18/600; the footer padded
// 12 16 24 over a 1dp line, its help link 44 high.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12, paddingRight: 8, paddingLeft: 4 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  body: { flex: 1 },
  content: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  placeholder: { height: 220, margin: 16, borderRadius: 12, backgroundColor: colors.surface },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  number: { color: colors.textSecondary, fontFamily: 'monospace', fontSize: 12 },
  card: { gap: 10, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  step: { flexDirection: 'row', gap: 12 },
  rail: { alignItems: 'center' },
  dot: { width: 12, height: 12, marginTop: 3, borderRadius: 999, borderWidth: 2, borderColor: colors.borderControl },
  dotDone: { borderWidth: 0, backgroundColor: colors.brand },
  line: { width: 2, flexGrow: 1, minHeight: 22, backgroundColor: colors.border },
  lineDone: { backgroundColor: colors.brand },
  stepRow: { flex: 1, flexDirection: 'row', justifyContent: 'space-between' },
  stepGap: { paddingBottom: 10 },
  stepLabel: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  stepLater: { color: colors.textSecondary },
  stepDate: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  itemsHead: { color: colors.textTertiary, fontFamily: fontFamily.bold, fontSize: 11, letterSpacing: 0.2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photo: { width: 48, height: 64, borderRadius: 12, backgroundColor: colors.surface },
  noPhoto: { alignItems: 'center', justifyContent: 'center' },
  itemText: { flex: 1, minWidth: 0, gap: 2 },
  itemTitle: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  itemQuantity: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 13 },
  itemPrice: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  divider: { height: 1, backgroundColor: colors.border },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  payText: { flex: 1, color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 14 },
  total: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 18 },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: {
    gap: 8,
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  help: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  helpText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 120,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 17, 17, 0.86)',
  },
});
