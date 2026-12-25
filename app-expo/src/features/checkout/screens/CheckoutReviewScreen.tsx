import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { deliveryLine } from '../../../lib/address';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { spacedPhone } from '../../../lib/phone';
import { Button, Divider, fontFamily, Icon, makeStyles, radii, RadioRow, ScreenHeader, Text } from '../../../ui';
import type { CoreAttempt, DeliveryPayment, StartInput } from '../api/checkout';
import { useCheckoutAddresses, usePaymentOptions } from '../api/checkoutOptions';
import { useCheckout } from '../CheckoutContext';
import {
  addressToQuote,
  copyIsCurrent,
  editedSince,
  endedKey,
  fingerprintOf,
  sameBag,
  savedAddressOf,
  startFailureKey,
  type Piece,
} from '../domain/review';

export interface CheckoutReviewScreenProps {
  /** The address just picked on Addresses (opened from Change), if any. */
  pickedAddressId: string | null;
  /** The bag as the phone holds it now, so an older quote for another bag is asked for again; null until read. */
  bag: readonly Piece[] | null;
  /** Counts each time the review comes into view; a refused quote is asked for again then. */
  visit: number;
  onBack: () => void;
  onChangeAddress: (currentId: string | null) => void;
  onEditAddress: (addressId: string) => void;
  onAddAddress: () => void;
  /** Placed, or Place order is on its way with no answer yet: show the result screen. */
  onResult: () => void;
}

const CHANGE_ICON_DP = 15;
const NOTE_ICON_DP = 16;
/** Change's box is 26 high; the slop keeps the 48 touch target. */
const CHANGE_SLOP = { top: 11, bottom: 11 };

const same = (a: StartInput | null, b: StartInput | null) =>
  a !== null && b !== null && a.addressId === b.addressId && a.paymentMethod === b.paymentMethod;

/**
 * Review your order (S-31): where it goes, how it is paid, Core's quote per shop and the total, and
 * Place order. Every figure is Core's (section 11.2); the quote is held in memory only. Change opens
 * Addresses (S-32), where tapping an address delivers there.
 *
 * Not in the design: the MRP and discount rows are left out, because Core's quote has no MRP
 * (decided 2026-12-17); the loading, no-address and refusal states; and, when Core ends a review
 * (the bag changed, a price changed, 30 minutes passed), the reason above a fresh quote.
 */
export function CheckoutReviewScreen({
  pickedAddressId,
  bag,
  visit,
  onBack,
  onChangeAddress,
  onEditAddress,
  onAddAddress,
  onResult,
}: CheckoutReviewScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const { engine, state } = useCheckout();
  const choices = useCheckoutAddresses();
  const payments = usePaymentOptions();
  const [method, setMethod] = useState<DeliveryPayment | null>(null);
  /** The attempt already handed to `onResult`, so the result opens once for it. */
  const shown = useRef<string | null>(null);
  /** The quote already on review when the screen opened: left from an earlier visit. */
  const [openedWith] = useState(() => engine?.getState().attempt?.id ?? null);

  const saved = choices.kind === 'ready' ? choices.addresses : [];
  const methods = payments.kind === 'ready' ? payments.methods : [];
  const attempt = state?.attempt ?? null;
  const phase = state?.phase ?? 'idle';
  const requested = state?.requested ?? null;
  // The saved address the quote on review was asked for: known when this run asked for it (still
  // so after that address is edited), else recognised by Core's copy (a quote from an earlier run).
  const onReview =
    attempt && phase === 'open' ? (requested?.addressId ?? savedAddressOf(attempt.deliveryAddress, saved)) : null;
  const addressId = choices.kind === 'ready' ? addressToQuote(pickedAddressId, onReview, saved) : null;
  const reviewMethod =
    attempt && methods.includes(attempt.paymentMethod as DeliveryPayment)
      ? (attempt.paymentMethod as DeliveryPayment)
      : null;
  const wantedMethod = method ?? reviewMethod ?? methods[0] ?? null;
  const wanted: StartInput | null = addressId && wantedMethod ? { addressId, paymentMethod: wantedMethod } : null;
  /** The saved address to quote for as it is now, every field: kept with the request. */
  const wantedFrom = wanted ? fingerprintOf(wanted.addressId, saved) : null;

  // A quote from an earlier visit or run may be for a bag that has changed since. Only such a quote is
  // checked, so one Core makes differently from the bag held here is never asked for again and again.
  const bagChanged =
    attempt !== null &&
    bag !== null &&
    (requested === null || attempt.id === openedWith) &&
    !sameBag(attempt.lines, bag);

  // The quote on review must be for what is chosen, and for the saved address as it is now: Core
  // keeps its own copy of the address in a quote and delivers there, so an edit since (Edit on
  // Addresses, say) asks again. One resumed from before (asked for in an earlier run of the app)
  // is checked by its address, every field, and its way to pay.
  const reviewMatches =
    phase === 'open' &&
    wanted !== null &&
    !bagChanged &&
    (requested
      ? same(requested, wanted) && !editedSince(requested.addressId, state?.requestedFrom ?? null, saved)
      : attempt !== null &&
        onReview === wanted.addressId &&
        reviewMethod === wanted.paymentMethod &&
        copyIsCurrent(attempt.deliveryAddress, onReview, saved));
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
    void engine.start(wanted, wantedFrom);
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
    // The quote must be the one for what is chosen now, not one about to be asked for again.
    if (!reviewMatches) return;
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

  // Core delivers to the address copied into the quote, so an open quote can be placed only while a
  // saved address is chosen for it: with every address deleted, nothing is left to deliver to. An
  // order already on its way keeps the footer.
  const showFooter =
    attempt !== null && ((phase === 'open' && wanted !== null) || phase === 'confirming' || phase === 'reconciling');
  const failure = phase === 'open' && state?.failure ? t('checkout.placeFailed') : null;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={t('checkout.title')} titleVariant="headline" onBack={onBack} />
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
            label={t('checkout.placeWithTotal', { total: formatPaise(attempt.totalPaise) })}
            busy={phase === 'confirming'}
            disabled={phase !== 'open' || !reviewMatches}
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
  const styles = useStyles();
  const address = attempt.deliveryAddress;
  const detail = [address.landmark, spacedPhone(address.phone)].filter((part) => part.trim()).join(' · ');
  const single = attempt.groups.length === 1 ? attempt.groups[0] : null;
  return (
    <ScrollView contentContainerStyle={[styles.content, locked ? styles.locked : null]}>
      <View style={styles.sectionHead}>
        <NativeText style={styles.sectionTitle} accessibilityRole="header">
          {t('checkout.deliverTo')}
        </NativeText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('checkout.changeLabel')}
          accessibilityState={{ disabled: locked }}
          disabled={locked}
          onPress={onChangeAddress}
          hitSlop={CHANGE_SLOP}
          style={styles.change}
        >
          <Icon name="pencil" size={CHANGE_ICON_DP} color="textPrimary" testID="checkout-change-icon" />
          <NativeText style={styles.changeText}>{t('checkout.change')}</NativeText>
        </Pressable>
      </View>
      <View style={styles.addressCard} testID="checkout-address">
        <NativeText style={styles.addressName}>{address.recipientName}</NativeText>
        <NativeText style={styles.addressLine}>{deliveryLine(address)}</NativeText>
        <NativeText style={styles.addressDetail}>{detail}</NativeText>
      </View>

      <NativeText style={[styles.sectionTitle, styles.paymentsTitle]} accessibilityRole="header">
        {t('checkout.payOnDelivery')}
      </NativeText>
      <View style={styles.payments} accessibilityRole="radiogroup">
        {methods.map((option) => (
          <RadioRow
            key={option}
            label={t(`checkout.method.${option}`)}
            checked={option === method}
            disabled={locked}
            onPress={() => onMethod(option)}
          />
        ))}
      </View>

      <View style={styles.summary} testID="checkout-summary">
        <NativeText style={styles.summaryHead}>
          {single
            ? t('checkout.oneDelivery', { shop: single.vendor.name })
            : t('checkout.deliveries', { count: attempt.groups.length })}
        </NativeText>
        <View style={styles.lines}>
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
        </View>
        <Divider style={styles.divider} />
        <View style={styles.lines}>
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
        </View>
        <View style={[styles.row, styles.totalRow]}>
          <NativeText style={styles.totalLabel}>{t('checkout.total')}</NativeText>
          <NativeText style={styles.total}>{formatPaise(attempt.totalPaise)}</NativeText>
        </View>
      </View>

      <View style={styles.note}>
        <View style={styles.noteIcon}>
          <Icon name="clock" size={NOTE_ICON_DP} color="textTertiary" />
        </View>
        <NativeText style={styles.noteText}>{t('checkout.held')}</NativeText>
      </View>
    </ScrollView>
  );
}

function Waiting({ label }: { label?: string }) {
  const styles = useStyles();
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
  const styles = useStyles();
  return (
    <View style={styles.message}>
      {title ? (
        <Text variant="title" style={styles.centered}>
          {title}
        </Text>
      ) : null}
      <Text color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {actions.map((action) => (
        <Button key={action.label} label={action.label} variant="secondary" size="medium" onPress={action.onPress} />
      ))}
    </View>
  );
}

// As in S-31, measured from the top of the safe area: the header ends at 58. Deliver to and Change
// share a 26 row at 82; the address card at 120 is ringed 2 in navy (padding 16 counts the ring), with
// its lines 4 and 5 apart. Pay on delivery at 236, then 52-high radio rows from 264. The order box at
// 382: its head, lines 9 and 8 apart, the divider 10 below them, Delivery 11 below that, and the total
// row 5 below, its two sizes bottom-aligned. The note sits 16 below the box. The footer has no line
// and keeps Place order 24 above the bottom.
// Dark (S-31): an ink screen, #1A1512 cards with a #2E2622 line (the address card ringed amber), paper
// titles and Change, and the kit radio and button.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  notice: {
    marginTop: 8,
    marginHorizontal: 16,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.field,
    backgroundColor: c.brandSoft,
  },
  body: { flex: 1 },
  content: { paddingTop: 24, paddingHorizontal: 16, paddingBottom: 16 },
  locked: { opacity: 0.6 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 26 },
  sectionTitle: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 19, lineHeight: 23 },
  // 81 wide, 4 in from each side, running 3 past the content's right edge (x296 to x377 on S-31).
  change: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 26,
    minWidth: 81,
    paddingHorizontal: 4,
    marginRight: -3,
  },
  changeText: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 17 },
  addressCard: {
    marginTop: 12,
    minHeight: 96,
    padding: 16 - 2,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: c.brand,
    backgroundColor: c.card,
  },
  addressName: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 20 },
  addressLine: {
    marginTop: 4,
    color: c.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 18,
  },
  addressDetail: {
    marginTop: 5,
    color: c.textTertiary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 17,
  },
  paymentsTitle: { marginTop: 20 },
  payments: { marginTop: 5 },
  summary: {
    marginTop: 14,
    paddingTop: 16 - 1,
    paddingHorizontal: 16 - 1,
    paddingBottom: 16,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  summaryHead: { color: c.textTertiary, fontFamily: fontFamily.semibold, fontSize: 12, lineHeight: 15 },
  lines: { gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  lineText: { flex: 1, color: c.textPrimary, fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 18 },
  linePrice: {
    color: c.textPrimary,
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 18,
    textAlign: 'right',
  },
  divider: { marginTop: 10, marginBottom: 11 },
  small: { color: c.textSecondary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 17 },
  totalRow: { marginTop: 5, alignItems: 'flex-end' },
  totalLabel: { color: c.textPrimary, fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 20 },
  total: { color: c.textPrimary, fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 29 },
  note: { flexDirection: 'row', gap: 8, marginTop: 16 },
  noteIcon: { marginTop: 1 },
  noteText: {
    flex: 1,
    maxWidth: 320,
    color: c.textTertiary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 19.6,
  },
  waiting: { padding: 16, gap: 12 },
  placeholder: { height: 260, borderRadius: radii.md, backgroundColor: c.surface },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: { gap: 8, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 24 },
}));
