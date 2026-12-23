import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { dayAndTime } from '../../../lib/dates';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, fontFamily, Icon, makeStyles, Pill, radii, Text, useColors } from '../../../ui';
import type { CoreAttempt } from '../api/checkout';
import { useCheckout } from '../CheckoutContext';
import { endedKey } from '../domain/review';

export interface CheckoutResultScreenProps {
  onViewOrders: () => void;
  onKeepSwiping: () => void;
  onBackToBag: () => void;
}

type Order = CoreAttempt['orders'][number];

const MARK_DP = 88;
const CHECK_DP = 40;
const DOT_DP = 12;
const RAIL_DP = 2;
/** A dot sits 4 below the top of its step's label, so its centre is 10 down. */
const DOT_TOP_DP = 4;

/**
 * After Place order (architecture section 11.2):
 * - Placed: "Your order is placed!" (S-34), one card per shop's order.
 * - The outcome unknown: "Finishing your order…" with Stop this order (rule 4). It says stopped
 *   only when Core answers that it is cancelled; an order Core had already placed is shown.
 * - Not placed: Core's reason.
 * Leaving the screen ends the finished checkout, so it does not open again.
 *
 * Not in the design: Finishing, Stopped and Not placed; more than one shop's order. The order number
 * is in Roboto Mono (typography.mono).
 */
export function CheckoutResultScreen({ onViewOrders, onKeepSwiping, onBackToBag }: CheckoutResultScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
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
  const styles = useStyles();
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
        <View style={styles.mark} testID="order-placed-mark">
          <Icon name="check" size={CHECK_DP} color="brand" />
        </View>
        <Text variant="headlineSmall" accessibilityRole="header" style={styles.heroTitle}>
          {title}
        </Text>
        <NativeText style={styles.heroBody}>{note ?? `${confirm} ${pay}`}</NativeText>
      </View>
      <View style={styles.cards}>
        {orders.map((order) => (
          <OrderCard key={order.id} order={order} shop={orders.length > 1 ? order.vendor.name : null} />
        ))}
      </View>
      <View style={styles.grow} />
      <View style={styles.buttons}>
        <Button label={t('checkoutResult.viewOrders')} onPress={onViewOrders} />
        <Button label={t('checkoutResult.keepSwiping')} variant="secondary" size="medium" onPress={onKeepSwiping} />
      </View>
    </ScrollView>
  );
}

function OrderCard({ order, shop }: { order: Order; shop: string | null }) {
  const { t } = useTranslation();
  const styles = useStyles();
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
          <Text variant="mono" color="textTertiary">
            {order.number}
          </Text>
        </View>
        <Pill label={t(`checkoutResult.status.${order.status}`)} icon="clock" testID="order-status" />
      </View>
      <View style={styles.timeline}>
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          return (
            <View key={step.label} style={[styles.step, last ? null : styles.stepGap]}>
              {/* The rail runs from this dot's centre to the next one's, behind both dots. */}
              {last ? null : <View style={styles.rail} />}
              <View style={[styles.dot, step.done ? styles.dotDone : styles.dotLater]} />
              <View style={styles.stepText}>
                <NativeText style={[styles.stepLabel, step.done ? null : styles.stepLabelLater]}>
                  {step.label}
                </NativeText>
                {step.hint ? <NativeText style={styles.stepHint}>{step.hint}</NativeText> : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function Finishing({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  return (
    <View style={styles.centeredPage} accessibilityLiveRegion="polite">
      <ActivityIndicator color={c.brand} size="large" />
      <Text variant="headlineSmall" accessibilityRole="header" style={styles.heroTitle}>
        {t('checkoutResult.finishingTitle')}
      </Text>
      <NativeText style={styles.heroBody}>{t('checkoutResult.finishingBody')}</NativeText>
      <View style={styles.wide}>
        <Button
          label={t(stopping ? 'checkoutResult.stopping' : 'checkoutResult.stop')}
          variant="secondary"
          size="medium"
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
  const styles = useStyles();
  return (
    <View style={styles.centeredPage}>
      <Text variant="headlineSmall" accessibilityRole="header" style={styles.heroTitle}>
        {title}
      </Text>
      {body ? <NativeText style={styles.heroBody}>{body}</NativeText> : null}
      <View style={styles.wide}>
        <Button label={t('checkoutResult.backToBag')} variant="secondary" size="medium" onPress={onBackToBag} />
      </View>
    </View>
  );
}

// As in S-34, measured from the top of the safe area: the 88 mark at 56, the title 20 below it, the
// body 9 below the title and 290 wide. The order card 20 below the body: padded 16 (20 at the top,
// both counting its 1 line), the number and the Placed pill on one 22 row, the timeline 12 below. The
// rail is 2 wide in the line colour; done dots are navy, later ones card-white in a 1.5 grey ring. Each
// step's label is 18 high with its hint 2 below; a step is at least 30 high and 12 from the next, so
// the steps sit at 320, 368, 416 and 458. The buttons 12 apart, 30 above the bottom.
// Dark (S-34): an ink screen, #1A1512 cards with a #2E2622 line, the done dot and spinner amber, the
// number #B5AA9C and the Placed pill #241D19 with a paper label.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  page: { flexGrow: 1, paddingTop: 56, paddingHorizontal: 16, paddingBottom: 30 },
  hero: { alignItems: 'center' },
  mark: {
    width: MARK_DP,
    height: MARK_DP,
    borderRadius: MARK_DP / 2,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { marginTop: 20, textAlign: 'center' },
  heroBody: {
    marginTop: 9,
    maxWidth: 290,
    color: c.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    textAlign: 'center',
  },
  cards: { marginTop: 20, gap: 12 },
  card: {
    paddingTop: 20 - 1,
    paddingHorizontal: 16 - 1,
    paddingBottom: 16 - 1,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 22 },
  cardId: { flexShrink: 1, gap: 2 },
  shop: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 18 },
  // The dots sit 2 further in than the number (x34 on S-34), so the rail's centre is at x40.
  timeline: { marginTop: 12, marginLeft: 2 },
  step: { flexDirection: 'row', gap: 10, minHeight: 30 },
  stepGap: { paddingBottom: 12 },
  rail: {
    position: 'absolute',
    left: (DOT_DP - RAIL_DP) / 2,
    top: DOT_TOP_DP + DOT_DP / 2,
    bottom: -(DOT_TOP_DP + DOT_DP / 2),
    width: RAIL_DP,
    backgroundColor: c.border,
  },
  dot: { width: DOT_DP, height: DOT_DP, marginTop: DOT_TOP_DP, borderRadius: DOT_DP / 2 },
  dotDone: { backgroundColor: c.brand },
  dotLater: { borderWidth: 1.5, borderColor: c.borderControl, backgroundColor: c.card },
  stepText: { flex: 1, gap: 2 },
  stepLabel: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 18 },
  stepLabelLater: { color: c.textSecondary },
  stepHint: { color: c.textTertiary, fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 16 },
  grow: { flexGrow: 1, minHeight: 24 },
  buttons: { gap: 12 },
  centeredPage: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  wide: { alignSelf: 'stretch', marginTop: 24 },
}));
