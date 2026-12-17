import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { dayAndTime } from '../../../lib/dates';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, colors, fontFamily, Text } from '../../../ui';
import type { CoreAttempt } from '../api/checkout';
import { useCheckout } from '../CheckoutContext';
import { endedKey } from '../domain/review';

export interface CheckoutResultScreenProps {
  onViewOrders: () => void;
  onKeepSwiping: () => void;
  onBackToBag: () => void;
}

type Order = CoreAttempt['orders'][number];

const TICK_DP = 40;
const PILL_ICON_DP = 14;

/**
 * After Place order (architecture section 11.2):
 * - Placed: "Your order is placed!" (design screen "OrderPlaced"), one card per shop's order.
 * - The outcome unknown: "Finishing your order…" with Stop this order (rule 4). It says stopped
 *   only when Core answers that it is cancelled; an order Core had already placed is shown.
 * - Not placed: Core's reason.
 * Leaving the screen ends the finished checkout, so it does not open again.
 *
 * Not in the design: Finishing, Stopped and Not placed; more than one shop's order; the order
 * number in the phone's own monospace font (JetBrains Mono is not bundled).
 */
export function CheckoutResultScreen({ onViewOrders, onKeepSwiping, onBackToBag }: CheckoutResultScreenProps) {
  const { t } = useTranslation();
  const { engine, state } = useCheckout();
  /** Stop this order was pressed: an order found placed then "went through" rather than "earlier". */
  const [stopAsked, setStopAsked] = useState(false);

  // Leaving: a placed or ended checkout is done with (the pointer is cleared).
  useEffect(
    () => () => {
      const phase = engine?.getState().phase;
      if (phase === 'committed' || phase === 'closed') engine?.acknowledge();
    },
    [engine],
  );

  function stop(): void {
    setStopAsked(true);
    void engine?.stop();
  }

  let content: ReactNode;
  if (state?.phase === 'committed' && state.attempt) {
    content = (
      <Placed
        attempt={state.attempt}
        title={
          state.earlierOrder
            ? t(stopAsked ? 'checkoutResult.tooLateTitle' : 'checkoutResult.earlierTitle')
            : t(state.attempt.orders.length > 1 ? 'checkoutResult.placedTitleMany' : 'checkoutResult.placedTitle')
        }
        note={state.earlierOrder ? t(stopAsked ? 'checkoutResult.tooLateBody' : 'checkoutResult.earlierBody') : null}
        onViewOrders={onViewOrders}
        onKeepSwiping={onKeepSwiping}
      />
    );
  } else if (state?.phase === 'closed' && state.ended) {
    const stopped = state.ended.reason === 'CANCELLED_BY_CUSTOMER';
    content = (
      <Ended
        title={t(stopped ? 'checkoutResult.stoppedTitle' : 'checkoutResult.notPlacedTitle')}
        body={t(
          stopped
            ? 'checkoutResult.stoppedBody'
            : `checkoutResult.notPlaced.${endedKey(state.ended.status, state.ended.reason)}`,
        )}
        onBackToBag={onBackToBag}
      />
    );
  } else if (state?.orderSent) {
    content = <Finishing stopping={state.phase === 'cancelling'} onStop={stop} />;
  } else {
    content = <Ended title={t('checkoutResult.nothing')} onBackToBag={onBackToBag} />;
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      {content}
    </SafeAreaView>
  );
}

function Placed({
  attempt,
  title,
  note,
  onViewOrders,
  onKeepSwiping,
}: {
  attempt: CoreAttempt;
  title: string;
  note: string | null;
  onViewOrders: () => void;
  onKeepSwiping: () => void;
}) {
  const { t } = useTranslation();
  const orders = attempt.orders;
  const total = formatPaise(attempt.totalPaise);
  const confirm =
    orders.length === 1
      ? t('checkoutResult.confirmOne', { shop: orders[0]!.vendor.name })
      : t('checkoutResult.confirmMany', { count: orders.length });
  const pay = t(attempt.paymentMethod === 'UPI_ON_DELIVERY' ? 'checkoutResult.payUpi' : 'checkoutResult.payCod', {
    total,
  });
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.hero}>
        <View style={styles.tick}>
          <Ionicons name="checkmark" size={TICK_DP} color={colors.brandDeep} />
        </View>
        <NativeText style={styles.heroTitle} accessibilityRole="header">
          {title}
        </NativeText>
        <NativeText style={styles.heroBody}>{note ?? `${confirm} ${pay}`}</NativeText>
      </View>
      {orders.map((order) => (
        <OrderCard key={order.id} order={order} shop={orders.length > 1 ? order.vendor.name : null} />
      ))}
      <View style={styles.grow} />
      <View style={styles.buttons}>
        <Button label={t('checkoutResult.viewOrders')} onPress={onViewOrders} />
        <Button label={t('checkoutResult.keepSwiping')} variant="secondary" onPress={onKeepSwiping} />
      </View>
    </ScrollView>
  );
}

function OrderCard({ order, shop }: { order: Order; shop: string | null }) {
  const { t } = useTranslation();
  const steps: { label: string; hint?: string; done: boolean }[] = [
    {
      label: t('checkoutResult.stepPlaced'),
      hint: dayAndTime(order.placedAt, new Date(), t('checkoutResult.today')),
      done: true,
    },
    { label: t('checkoutResult.stepConfirmed'), hint: t('checkoutResult.stepConfirmedHint'), done: false },
    { label: t('checkoutResult.stepShipped'), done: false },
    { label: t('checkoutResult.stepDelivered', { total: formatPaise(order.totalPaise) }), done: false },
  ];
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <View style={styles.cardId}>
          {shop ? <NativeText style={styles.shop}>{shop}</NativeText> : null}
          <NativeText style={styles.number}>{order.number}</NativeText>
        </View>
        <View style={styles.pill}>
          <Ionicons name="time-outline" size={PILL_ICON_DP} color={colors.textPrimary} />
          <NativeText style={styles.pillText}>{t(`checkoutResult.status.${order.status}`)}</NativeText>
        </View>
      </View>
      <View>
        {steps.map((step, index) => (
          <View key={step.label} style={styles.step}>
            <View style={styles.rail}>
              <View style={[styles.dot, step.done ? styles.dotDone : null]} />
              {index < steps.length - 1 ? <View style={styles.line} /> : null}
            </View>
            <View style={index < steps.length - 1 ? styles.stepText : null}>
              <NativeText style={[styles.stepLabel, step.done ? null : styles.stepLabelLater]}>{step.label}</NativeText>
              {step.hint ? <NativeText style={styles.stepHint}>{step.hint}</NativeText> : null}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function Finishing({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.centeredPage} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.brand} size="large" />
      <NativeText style={styles.heroTitle} accessibilityRole="header">
        {t('checkoutResult.finishingTitle')}
      </NativeText>
      <NativeText style={styles.heroBody}>{t('checkoutResult.finishingBody')}</NativeText>
      <View style={styles.wide}>
        <Button
          label={t(stopping ? 'checkoutResult.stopping' : 'checkoutResult.stop')}
          variant="secondary"
          busy={stopping}
          disabled={stopping}
          onPress={onStop}
        />
      </View>
    </View>
  );
}

function Ended({ title, body, onBackToBag }: { title: string; body?: string; onBackToBag: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.centeredPage}>
      <NativeText style={styles.heroTitle} accessibilityRole="header">
        {title}
      </NativeText>
      {body ? (
        <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
          {body}
        </Text>
      ) : null}
      <View style={styles.wide}>
        <Button label={t('checkoutResult.backToBag')} variant="secondary" onPress={onBackToBag} />
      </View>
    </View>
  );
}

// As in the screen: padded 0 16 28 with 24 between parts; an 88 tick circle in pale navy; the
// title 26/700; the card padded 16 with 14 between rows, 12 corners, a 1dp line; the timeline's
// dots 12 across, navy when done and grey rings after, joined by a 2dp line; two 52 buttons.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  page: { flexGrow: 1, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 28, gap: 24 },
  hero: { alignItems: 'center', gap: 10 },
  tick: {
    width: 88,
    height: 88,
    borderRadius: 999,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    marginTop: 6,
    color: colors.textPrimary,
    fontFamily: fontFamily.bold,
    fontSize: 26,
    lineHeight: 31,
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  heroBody: {
    maxWidth: 300,
    color: colors.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 19.6,
    textAlign: 'center',
  },
  card: { gap: 14, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardId: { gap: 2 },
  shop: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  number: { color: colors.textSecondary, fontFamily: 'monospace', fontSize: 12 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingLeft: 8,
    paddingRight: 10,
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  pillText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 12 },
  step: { flexDirection: 'row', gap: 12 },
  rail: { alignItems: 'center' },
  dot: { width: 12, height: 12, marginTop: 3, borderRadius: 999, borderWidth: 2, borderColor: colors.borderControl },
  dotDone: { borderWidth: 0, backgroundColor: colors.brand },
  line: { width: 2, flexGrow: 1, minHeight: 26, backgroundColor: colors.border },
  stepText: { paddingBottom: 12 },
  stepLabel: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  stepLabelLater: { color: colors.textSecondary },
  stepHint: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  grow: { flexGrow: 1 },
  buttons: { gap: 12 },
  centeredPage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  wide: { alignSelf: 'stretch', marginTop: 12 },
});
