import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { Button, fontFamily, Icon, makeStyles, Pill, radii, ScreenHeader, Text, useColors } from '../../../ui';
import { ADDRESSES_MAX, useAddressChanges, useAddresses, type Address } from '../api/addresses';
import { phoneLine, placeLine, streetLine } from '../domain/addressLines';

/** Addresses opened from Change on Review your order: tapping a card delivers there. */
export interface AddressPick {
  /** The address on review; when it is not saved (any more), the default shows as chosen. */
  selectedId: string | null;
  onPick: (addressId: string) => void;
}

export interface AddressListScreenProps {
  onBack: () => void;
  onAdd: () => void;
  onEdit: (addressId: string) => void;
  /** Pick mode, from checkout. Without it the screen is Profile's Addresses. */
  pick?: AddressPick;
}

const ACTION_ICON_DP = 20;
const ACTION_BOX_DP = 36;
/** The 36 boxes keep the 48 touch target. */
const ACTION_SLOP = (48 - ACTION_BOX_DP) / 2;
const ACTION_GAP_DP = 10;
/** On S-32 the Edit and Delete boxes sit 10 below a card's top and 28 in from its right edge. */
const ACTIONS_TOP_DP = 10;
const ACTIONS_RIGHT_DP = 28;
const CARD_INSET_DP = 16;
const INFO_ICON_DP = 14;
const NOTICE_MS = 3_000;

/** The card that shows as chosen in pick mode: the one on review, else the default, else the first. */
function chosenId(selectedId: string | null, addresses: readonly Address[]): string | null {
  if (selectedId && addresses.some((address) => address.id === selectedId)) return selectedId;
  return addresses.find((address) => address.isDefault)?.id ?? addresses[0]?.id ?? null;
}

/**
 * Addresses (S-32): the saved addresses, the default first, each with Edit, Delete and Make default,
 * and Add a new address. Opened from Profile, and from Change on Review your order (S-31) in pick
 * mode, where tapping a card delivers there and the chosen card carries the navy ring instead of the
 * default. Deleting the address on review is safe: the review asks Core for a new quote when it
 * comes back into view.
 *
 * Not in the design: deleting asks first, the empty state, the 10-address limit message, and how a
 * card is picked (the design draws only Profile's list).
 */
export function AddressListScreen({ onBack, onAdd, onEdit, pick }: AddressListScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const state = useAddresses();
  const changes = useAddressChanges();
  /** The address a change is on its way for: dimmed, its buttons off. */
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function run(addressId: string, change: () => Promise<void>, doneKey: string): void {
    setBusy(addressId);
    change()
      .then(
        () => setNotice(t(doneKey)),
        (error: unknown) => {
          const offline = (error as Partial<AppError> | null)?.kind === 'network';
          setNotice(t(offline ? 'addresses.changeOffline' : 'addresses.changeFailed'));
        },
      )
      .finally(() => setBusy(null));
  }

  function confirmDelete(address: Address): void {
    Alert.alert(t('addresses.deleteTitle'), t('addresses.deleteBody', { name: address.recipientName }), [
      { text: t('addresses.keep'), style: 'cancel' },
      {
        text: t('addresses.delete'),
        style: 'destructive',
        onPress: () => run(address.id, () => changes.remove(address.id), 'addresses.deleted'),
      },
    ]);
  }

  function add(count: number): void {
    if (count >= ADDRESSES_MAX) {
      setNotice(t('addresses.limit', { max: ADDRESSES_MAX }));
      return;
    }
    onAdd();
  }

  function body(): ReactNode {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="addresses-loading" />;
    if (state.kind === 'failed') {
      return (
        <View style={styles.message}>
          <Text color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'addresses.offline' : 'addresses.loadFailed')}
          </Text>
          <Button label={t('addresses.tryAgain')} variant="secondary" size="medium" onPress={state.retry} />
        </View>
      );
    }
    if (state.addresses.length === 0) {
      return (
        <View style={styles.message}>
          <Text variant="title" style={styles.centered}>
            {t('addresses.emptyTitle')}
          </Text>
          <Text color="textSecondary" style={styles.centered}>
            {t('addresses.emptyBody')}
          </Text>
        </View>
      );
    }
    const chosen = pick ? chosenId(pick.selectedId, state.addresses) : null;
    return (
      <ScrollView
        contentContainerStyle={styles.content}
        accessibilityRole={pick ? 'radiogroup' : undefined}
        testID="addresses-list"
      >
        {state.addresses.map((address) => (
          <AddressCard
            key={address.id}
            address={address}
            ringed={pick ? address.id === chosen : address.isDefault}
            pick={pick ? { chosen: address.id === chosen, onPress: () => pick.onPick(address.id) } : null}
            busy={busy === address.id}
            locked={busy !== null}
            onEdit={() => onEdit(address.id)}
            onDelete={() => confirmDelete(address)}
            onMakeDefault={() => run(address.id, () => changes.makeDefault(address), 'addresses.madeDefault')}
          />
        ))}
        <View style={styles.info}>
          <View style={styles.infoIcon}>
            <Icon name="info" size={INFO_ICON_DP} color="textTertiary" />
          </View>
          <NativeText style={styles.infoText}>{t('addresses.info')}</NativeText>
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={t('addresses.title')} titleVariant="headlineSmall" onBack={onBack} />
      <View style={styles.body}>{body()}</View>
      {state.kind === 'ready' ? (
        <View style={styles.footer}>
          <Button label={t('addresses.add')} icon="plus" onPress={() => add(state.addresses.length)} />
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

function AddressCard({
  address,
  ringed,
  pick,
  busy,
  locked,
  onEdit,
  onDelete,
  onMakeDefault,
}: {
  address: Address;
  /** The navy ring: the default on Profile's list, the chosen card in pick mode. */
  ringed: boolean;
  /** In pick mode: whether this card is the chosen one, and what tapping it does. */
  pick: { chosen: boolean; onPress: () => void } | null;
  busy: boolean;
  /** Another change is on its way: nothing else is started until it is answered. */
  locked: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onMakeDefault: () => void;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const name = address.recipientName;
  const ring = ringed ? 2 : 1;
  // A design stroke sits inside the card without moving its content, so the insets give it back.
  const frame = {
    padding: CARD_INSET_DP - ring,
    borderWidth: ring,
    borderColor: ringed ? c.brand : c.border,
  };
  const details = (
    <>
      <View style={styles.labelRow}>
        <NativeText style={styles.label}>{t(`addresses.label.${address.label}`)}</NativeText>
        {address.isDefault ? <Pill label={t('addresses.default')} tone="brand" /> : null}
      </View>
      <NativeText style={styles.name}>{name}</NativeText>
      <NativeText style={styles.line}>{streetLine(address)}</NativeText>
      <NativeText style={[styles.line, styles.secondLine]}>{placeLine(address)}</NativeText>
      <NativeText style={styles.phone}>{phoneLine(address.phone)}</NativeText>
    </>
  );
  return (
    <View
      style={[styles.card, frame, busy ? styles.cardBusy : null]}
      accessibilityState={{ busy }}
      testID={`address-${address.id}`}
    >
      {pick ? (
        <Pressable
          accessibilityRole="radio"
          accessibilityLabel={t('addressPick.choose', { name, street: streetLine(address) })}
          accessibilityState={{ checked: pick.chosen, disabled: locked }}
          disabled={locked}
          onPress={pick.onPress}
        >
          {details}
        </Pressable>
      ) : (
        <View>{details}</View>
      )}
      {address.isDefault ? (
        // The default card ends 29 below the phone on S-32, where the others have Make default.
        <View style={styles.defaultEnd} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('addresses.makeDefaultFor', { name })}
          disabled={locked}
          onPress={onMakeDefault}
          style={styles.makeDefault}
        >
          <NativeText style={styles.makeDefaultText}>{t('addresses.makeDefault')}</NativeText>
        </Pressable>
      )}
      {/* Last, so the two boxes take touches over a pickable card. */}
      <View style={[styles.actions, { top: ACTIONS_TOP_DP - ring, right: ACTIONS_RIGHT_DP - ring }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('addresses.edit', { name })}
          disabled={locked}
          onPress={onEdit}
          hitSlop={ACTION_SLOP}
          style={styles.action}
        >
          <Icon name="pencil" size={ACTION_ICON_DP} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('addresses.deleteOne', { name })}
          disabled={locked}
          onPress={onDelete}
          hitSlop={ACTION_SLOP}
          style={styles.action}
        >
          <Icon name="trash" size={ACTION_ICON_DP} />
        </Pressable>
      </View>
    </View>
  );
}

// As in S-32, measured from the top of the safe area: the header ends at 58 and the first card starts
// at 72; cards 14 apart. Inside a card, from its top: the label and Default pill on a 22 row at 16, the
// name at 50, the two lines at 76 and 96, the phone at 120, and Make default's text at 152 in a 48
// touch row. The info line sits 20 below the last card. The footer has no line and keeps its button
// 24 above the bottom.
// Dark (S-32): #1A1512 cards with a #2E2622 line, the ringed card amber, the Default pill #241D19 with a
// paper label, and paper text on the toast.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flex: 1 },
  content: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  placeholder: { height: 150, margin: 16, borderRadius: radii.md, backgroundColor: c.surface },
  card: { borderRadius: radii.md, backgroundColor: c.card },
  cardBusy: { opacity: 0.5 },
  // Kept clear of the Edit and Delete boxes on the right.
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 22,
    marginRight: ACTIONS_RIGHT_DP + 2 * ACTION_BOX_DP + ACTION_GAP_DP - CARD_INSET_DP + 8,
  },
  label: { color: c.textTertiary, fontFamily: fontFamily.semibold, fontSize: 12, lineHeight: 15 },
  name: { marginTop: 12, color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 20 },
  line: { marginTop: 6, color: c.textSecondary, fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 18 },
  secondLine: { marginTop: 2 },
  phone: { marginTop: 6, color: c.textTertiary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 17 },
  defaultEnd: { height: 13 },
  makeDefault: { alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center' },
  makeDefaultText: {
    color: c.textPrimary,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 18,
    textDecorationLine: 'underline',
  },
  actions: { position: 'absolute', flexDirection: 'row', gap: ACTION_GAP_DP },
  action: { width: ACTION_BOX_DP, height: ACTION_BOX_DP, alignItems: 'center', justifyContent: 'center' },
  info: { flexDirection: 'row', gap: 4, marginTop: 20 - 14 },
  infoIcon: { marginTop: 1 },
  infoText: {
    flex: 1,
    maxWidth: 330,
    color: c.textTertiary,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18.2,
  },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 24 },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 110,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: c.toast,
  },
}));
