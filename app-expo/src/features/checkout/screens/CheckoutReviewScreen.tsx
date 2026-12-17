import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { spacedPhone } from '../../../lib/phone';
import { Button, colors, fontFamily, Text } from '../../../ui';
import type { CoreAttempt, DeliveryPayment, StartInput } from '../api/checkout';
import { useCheckoutAddresses, usePaymentOptions } from '../api/checkoutOptions';
import { useCheckout } from '../CheckoutContext';
import { addressToQuote, deliveryLine, endedKey, savedAddressOf, startFailureKey } from '../domain/review';

export interface CheckoutReviewScreenProps {
  /** The address just chosen on the pick-an-address screen, if any. */
  pickedAddressId: string | null;
  /** Counts each time the review comes into view; a refused quote is asked for again then. */
  visit: number;
  onBack: () => void;
  onChangeAddress: (currentId: string | null) => void;
  onEditAddress: (addressId: string) => void;
  onAddAddress: () => void;
  /** Placed, or Place order is on its way with no answer yet: show the result screen. */
  onResult: () => void;
}

const BACK_ICON_DP = 24;
const CHANGE_ICON_DP = 16;
const NOTE_ICON_DP = 16;

const same = (a: StartInput | null, b: StartInput | null) =>
  a !== null && b !== null && a.addressId === b.addressId && a.paymentMethod === b.paymentMethod;

/**
 * Review your order (design screen "Checkout"): where it goes, how it is paid, Core's quote per
 * shop and the total, and Place order. Every figure is Core's (section 11.2); the quote is held
 * in memory only.
 *
 * Not in the design: the MRP and discount rows are left out, because Core's quote has no MRP
 * (decided 2026-12-17); the loading, no-address and refusal states; and, when Core ends a review
 * (the bag changed, a price changed, 30 minutes passed), the reason above a fresh quote.
 */
export function CheckoutReviewScreen({
  pickedAddressId,
  visit,
  onBack,
  onChangeAddress,
  onEditAddress,
  onAddAddress,
  onResult,
}: CheckoutReviewScreenProps) {
  const { t } = useTranslation();
  const { engine, state } = useCheckout();
  const choices = useCheckoutAddresses();
  const payments = usePaymentOptions();
  const [method, setMethod] = useState<DeliveryPayment | null>(null);
  /** The attempt already handed to `onResult`, so the result opens once for it. */
  const shown = useRef<string | null>(null);

  const saved = choices.kind === 'ready' ? choices.addresses : [];
  const methods = payments.kind === 'ready' ? payments.methods : [];
  const attempt = state?.attempt ?? null;
  const phase = state?.phase ?? 'idle';
  const onReview = attempt && phase === 'open' ? savedAddressOf(attempt.deliveryAddress, saved) : null;
  const addressId = choices.kind === 'ready' ? addressToQuote(pickedAddressId, onReview, saved) : null;
  const reviewMethod =
    attempt && methods.includes(attempt.paymentMethod as DeliveryPayment)
      ? (attempt.paymentMethod as DeliveryPayment)
      : null;
  const wantedMethod = method ?? reviewMethod ?? methods[0] ?? null;
  const wanted: StartInput | null = addressId && wantedMethod ? { addressId, paymentMethod: wantedMethod } : null;

  const requested = state?.requested ?? null;
  // The quote on review must be for what is chosen; one resumed from before (asked for in an
  // earlier run of the app) is checked by its address and way to pay.
  const reviewMatches =
    phase === 'open' &&
    wanted !== null &&
    (requested ? same(requested, wanted) : onReview === wanted.addressId && reviewMethod === wanted.paymentMethod);
  // Never twice in a row for the same choice: a refusal stays on screen until something changes.
  const needsQuote =
    wanted !== null &&
    ((phase === 'idle' && (!state?.failure || !same(requested, wanted))) ||
      phase === 'closed' ||
      (phase === 'open' && !reviewMatches));
  // Core ended the review before this one (rules 3 and 4): say why above the fresh quote.
  const ended = state?.phase === 'closed' ? state.ended : (state?.previousEnd ?? null);
  const notice = ended ? t(`checkout.ended.${endedKey(ended.status, ended.reason)}`) : null;

  // Opened, or come back to (from editing the address, say): a refused quote is asked for again.
  useEffect(() => {
    engine?.dismissFailure();
  }, [engine, visit]);

  useEffect(() => {
    if (!engine || !wanted || !needsQuote) return;
    void engine.start(wanted);
    // `wanted` is rebuilt each render; its parts are the dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, needsQuote, wanted?.addressId, wanted?.paymentMethod]);

  // Placed, or the order is on its way unanswered (rule 4: Finishing your order, with Stop).
  useEffect(() => {
    const goes = state?.phase === 'committed' || (state?.phase === 'reconciling' && state.orderSent);
    if (goes && state.attempt && shown.current !== state.attempt.id) {
      shown.current = state.attempt.id;
      onResult();
    }
  }, [state, onResult]);

  function place(): void {
    void engine?.confirm();
  }

  function body(): ReactNode {
    if (choices.kind === 'failed' || payments.kind === 'failed') {
      const retry = () => {
        if (choices.kind === 'failed') choices.retry();
        if (payments.kind === 'failed') payments.retry();
      };
      return <Message text={t('checkout.loadFailed')} actions={[{ label: t('checkout.tryAgain'), onPress: retry }]} />;
    }
    if (!engine || !state || choices.kind === 'loading' || payments.kind === 'loading') return <Waiting />;
    if (saved.length === 0) {
      return (
        <Message
          title={t('checkout.noAddressTitle')}
          text={t('checkout.noAddressBody')}
          actions={[{ label: t('checkout.addAddress'), onPress: onAddAddress }]}
        />
      );
    }
    if (methods.length === 0) return <Message text={t('checkout.noPayment')} />;
    if (phase === 'idle' && state.failure && !needsQuote) {
      const key = startFailureKey(state.failure.code);
      const chooseAnother = { label: t('checkout.chooseAnother'), onPress: () => onChangeAddress(addressId) };
      const actions =
        key === 'notServiceable' && addressId
          ? [{ label: t('checkout.editAddress'), onPress: () => onEditAddress(addressId) }, chooseAnother]
          : key === 'addressGone'
            ? [chooseAnother]
            : [{ label: t('checkout.tryAgain'), onPress: () => engine.dismissFailure() }];
      return <Message text={t(`checkout.failed.${key}`)} actions={actions} />;
    }
    if (!attempt || phase === 'idle' || phase === 'starting') return <Waiting label={t('checkout.quoting')} />;
    return (
      <Review
        attempt={attempt}
        methods={methods}
        method={reviewMethod}
        locked={phase !== 'open'}
        onMethod={setMethod}
        onChangeAddress={() => onChangeAddress(addressId)}
      />
    );
  }

  const showFooter = attempt !== null && (phase === 'open' || phase === 'confirming' || phase === 'reconciling');
  const failure = phase === 'open' && state?.failure ? t('checkout.placeFailed') : null;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('checkout.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <NativeText style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {t('checkout.title')}
        </NativeText>
      </View>
      {notice ? (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Text variant="caption" color="textPrimary">
            {notice}
          </Text>
        </View>
      ) : null}
      <View style={styles.body}>{body()}</View>
      {showFooter && attempt ? (
        <View style={styles.footer}>
          {phase === 'reconciling' ? (
            <Text variant="caption" color="textSecondary" style={styles.centered} accessibilityLiveRegion="polite">
              {t('checkout.checking')}
            </Text>
          ) : null}
          {failure ? (
            <Text variant="caption" color="danger" accessibilityRole="alert" style={styles.centered}>
              {failure}
            </Text>
          ) : null}
          <Button
            label={t('checkout.place', { total: formatPaise(attempt.totalPaise) })}
            busy={phase === 'confirming'}
            disabled={phase !== 'open'}
            onPress={place}
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function Review({
  attempt,
  methods,
  method,
  locked,
  onMethod,
  onChangeAddress,
}: {
  attempt: CoreAttempt;
  methods: readonly DeliveryPayment[];
  method: DeliveryPayment | null;
  /** A request is on its way: nothing changes until it is answered. */
  locked: boolean;
  onMethod: (method: DeliveryPayment) => void;
  onChangeAddress: () => void;
}) {
  const { t } = useTranslation();
  const address = attempt.deliveryAddress;
  const detail = [address.landmark, spacedPhone(address.phone)].filter((part) => part.trim()).join(' · ');
  const single = attempt.groups.length === 1 ? attempt.groups[0] : null;
  return (
    <ScrollView contentContainerStyle={[styles.content, locked ? styles.locked : null]}>
      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <NativeText style={styles.sectionTitle}>{t('checkout.deliverTo')}</NativeText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('checkout.changeLabel')}
            disabled={locked}
            onPress={onChangeAddress}
            style={styles.change}
          >
            <Ionicons name="create-outline" size={CHANGE_ICON_DP} color={colors.textPrimary} />
            <NativeText style={styles.changeText}>{t('checkout.change')}</NativeText>
          </Pressable>
        </View>
        <View style={styles.addressCard}>
          <NativeText style={styles.addressName}>{address.recipientName}</NativeText>
          <NativeText style={styles.addressLine}>{deliveryLine(address)}</NativeText>
          <NativeText style={styles.addressDetail}>{detail}</NativeText>
        </View>
      </View>

      <View style={styles.payments} accessibilityRole="radiogroup">
        <NativeText style={[styles.sectionTitle, styles.paymentsTitle]}>{t('checkout.payOnDelivery')}</NativeText>
        {methods.map((option) => {
          const selected = option === method;
          return (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={t(`checkout.method.${option}`)}
              accessibilityState={{ checked: selected, disabled: locked }}
              disabled={locked}
              onPress={() => onMethod(option)}
              style={styles.radioRow}
            >
              <View style={[styles.radio, selected ? styles.radioOn : null]} />
              <NativeText style={styles.radioText}>{t(`checkout.method.${option}`)}</NativeText>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.summary}>
        <NativeText style={styles.summaryHead}>
          {single
            ? t('checkout.oneDelivery', { shop: single.vendor.name })
            : t('checkout.deliveries', { count: attempt.groups.length })}
        </NativeText>
        {attempt.lines.map((item) => (
          <View key={item.variantId} style={styles.row}>
            <NativeText style={styles.lineText}>
              {item.size
                ? t('checkout.line', { title: item.title, size: item.size, quantity: item.quantity })
                : t('checkout.lineNoSize', { title: item.title, quantity: item.quantity })}
            </NativeText>
            <NativeText style={styles.linePrice}>{formatPaise(item.lineTotalPaise)}</NativeText>
          </View>
        ))}
        <View style={styles.divider} />
        {attempt.groups.map((group) => (
          <View key={group.vendor.id} style={styles.row}>
            <NativeText style={styles.small}>
              {single ? t('checkout.delivery') : t('checkout.deliveryFrom', { shop: group.vendor.name })}
            </NativeText>
            <NativeText style={styles.small}>
              {group.deliveryFeePaise === 0 ? t('checkout.free') : formatPaise(group.deliveryFeePaise)}
            </NativeText>
          </View>
        ))}
        <View style={[styles.row, styles.totalRow]}>
          <NativeText style={styles.totalLabel}>{t('checkout.total')}</NativeText>
          <NativeText style={styles.total}>{formatPaise(attempt.totalPaise)}</NativeText>
        </View>
      </View>

      <View style={styles.note}>
        <Ionicons name="time-outline" size={NOTE_ICON_DP} color={colors.textSecondary} style={styles.noteIcon} />
        <NativeText style={styles.noteText}>{t('checkout.held')}</NativeText>
      </View>
    </ScrollView>
  );
}

function Waiting({ label }: { label?: string }) {
  return (
    <View style={styles.waiting} testID="checkout-waiting">
      <View style={styles.placeholder} />
      {label ? (
        <Text variant="caption" color="textSecondary" style={styles.centered} accessibilityLiveRegion="polite">
          {label}
        </Text>
      ) : null}
    </View>
  );
}

function Message({
  title,
  text,
  actions = [],
}: {
  title?: string;
  text: string;
  actions?: readonly { label: string; onPress: () => void }[];
}) {
  return (
    <View style={styles.message}>
      {title ? (
        <Text variant="title" style={styles.centered}>
          {title}
        </Text>
      ) : null}
      <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {actions.map((action) => (
        <Button key={action.label} label={action.label} variant="secondary" onPress={action.onPress} />
      ))}
    </View>
  );
}

// As in the screen: the header padded 12 16 0 4 with a 48 back button and the title at 30/700;
// sections padded 12 16 16, 18 apart; section titles 19/600; the address ringed 2dp in navy and
// padded 15 with 12 corners; radios 18 across in rows 48 high; the summary padded 14 16 in a 1dp
// box; the footer padded 12 16 24 over a 1dp line.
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
  notice: {
    marginTop: 8,
    marginHorizontal: 16,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: colors.brandSoft,
  },
  body: { flex: 1 },
  content: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16, gap: 18 },
  locked: { opacity: 0.6 },
  section: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 19, letterSpacing: -0.1 },
  change: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40, paddingLeft: 8 },
  changeText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 13 },
  addressCard: { gap: 4, padding: 15, borderRadius: 12, borderWidth: 2, borderColor: colors.brand },
  addressName: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16 },
  addressLine: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19 },
  addressDetail: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  payments: { gap: 4 },
  paymentsTitle: { marginBottom: 4 },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  radio: { width: 18, height: 18, borderRadius: 999, borderWidth: 1.5, borderColor: colors.borderControl },
  radioOn: { borderWidth: 5, borderColor: colors.textPrimary },
  radioText: { color: colors.textPrimary, fontFamily: fontFamily.regular, fontSize: 14 },
  summary: {
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  summaryHead: { color: colors.textTertiary, fontFamily: fontFamily.bold, fontSize: 11, letterSpacing: 0.2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  lineText: { flex: 1, color: colors.textPrimary, fontFamily: fontFamily.regular, fontSize: 14 },
  linePrice: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  divider: { height: 1, backgroundColor: colors.border },
  small: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 13 },
  totalRow: { alignItems: 'baseline' },
  totalLabel: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16 },
  total: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 22 },
  note: { flexDirection: 'row', gap: 8 },
  noteIcon: { marginTop: 1 },
  noteText: { flex: 1, color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17.5 },
  waiting: { padding: 16, gap: 12 },
  placeholder: { height: 260, borderRadius: 12, backgroundColor: colors.surface },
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
});
