import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { ADDRESSES_MAX, useAddressChanges, useAddresses, type Address } from '../api/addresses';
import { phoneLine, placeLine, streetLine } from '../domain/addressLines';

export interface AddressListScreenProps {
  onBack: () => void;
  onAdd: () => void;
  onEdit: (addressId: string) => void;
}

const BACK_ICON_DP = 24;
const ACTION_ICON_DP = 24;
const INFO_ICON_DP = 16;
const NOTICE_MS = 3_000;

/**
 * Addresses (design screen "Addresses"): the saved addresses, the default first and ringed, each with
 * Edit, Delete and Make default, and Add a new address.
 *
 * Not in the design: deleting asks first, the empty state, and the 10-address limit message.
 */
export function AddressListScreen({ onBack, onAdd, onEdit }: AddressListScreenProps) {
  const { t } = useTranslation();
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

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="addresses-loading" />;
    if (state.kind === 'failed') {
      return (
        <View style={styles.message}>
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'addresses.offline' : 'addresses.loadFailed')}
          </Text>
          <Button label={t('addresses.tryAgain')} variant="secondary" onPress={state.retry} />
        </View>
      );
    }
    if (state.addresses.length === 0) {
      return (
        <View style={styles.message}>
          <Text variant="title" style={styles.centered}>
            {t('addresses.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('addresses.emptyBody')}
          </Text>
        </View>
      );
    }
    return (
      <ScrollView contentContainerStyle={styles.content}>
        {state.addresses.map((address) => (
          <AddressCard
            key={address.id}
            address={address}
            busy={busy === address.id}
            locked={busy !== null}
            onEdit={() => onEdit(address.id)}
            onDelete={() => confirmDelete(address)}
            onMakeDefault={() => run(address.id, () => changes.makeDefault(address), 'addresses.madeDefault')}
          />
        ))}
        <View style={styles.info}>
          <Ionicons name="information-circle-outline" size={INFO_ICON_DP} color={colors.textTertiary} />
          <NativeText style={styles.infoText}>{t('addresses.info')}</NativeText>
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('addresses.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {t('addresses.title')}
        </Text>
      </View>
      <View style={styles.body}>{body()}</View>
      {state.kind === 'ready' ? (
        <View style={styles.footer}>
          <Button label={t('addresses.add')} icon="add" onPress={() => add(state.addresses.length)} />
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

function AddressCard({
  address,
  busy,
  locked,
  onEdit,
  onDelete,
  onMakeDefault,
}: {
  address: Address;
  busy: boolean;
  /** Another change is on its way: nothing else is started until it is answered. */
  locked: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onMakeDefault: () => void;
}) {
  const { t } = useTranslation();
  const name = address.recipientName;
  return (
    <View
      style={[styles.card, address.isDefault ? styles.cardDefault : null, busy ? styles.cardBusy : null]}
      accessibilityState={{ busy }}
    >
      <View style={styles.cardTop}>
        <View style={styles.labelRow}>
          <NativeText style={styles.label}>{t(`addresses.label.${address.label}`)}</NativeText>
          {address.isDefault ? (
            <View style={styles.pill}>
              <NativeText style={styles.pillText}>{t('addresses.default')}</NativeText>
            </View>
          ) : null}
        </View>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('addresses.edit', { name })}
            disabled={locked}
            onPress={onEdit}
            style={styles.action}
          >
            <Ionicons name="create-outline" size={ACTION_ICON_DP} color={colors.textPrimary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('addresses.deleteOne', { name })}
            disabled={locked}
            onPress={onDelete}
            style={styles.action}
          >
            <Ionicons name="trash-outline" size={ACTION_ICON_DP} color={colors.textPrimary} />
          </Pressable>
        </View>
      </View>
      <NativeText style={styles.name}>{name}</NativeText>
      <NativeText style={styles.lines}>
        {streetLine(address)}
        {'\n'}
        {placeLine(address)}
      </NativeText>
      <NativeText style={styles.phone}>{phoneLine(address.phone)}</NativeText>
      {address.isDefault ? null : (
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
    </View>
  );
}

// As in the screen: the header padded 12 8 0 4 with a 48 back button and the title at 24/600; the
// list padded 12 16 16, 14 apart; the default card ringed 2dp in navy and padded 15, the others
// 1dp grey and padded 16, all with 12 corners; the footer padded 12 16 24 over a 1dp line.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12, paddingRight: 8, paddingLeft: 4 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  body: { flex: 1 },
  content: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  placeholder: { height: 150, margin: 16, borderRadius: 12, backgroundColor: colors.surface },
  card: {
    padding: 16,
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  cardDefault: { padding: 15, borderWidth: 2, borderColor: colors.brand },
  cardBusy: { opacity: 0.5 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { color: colors.textTertiary, fontFamily: fontFamily.bold, fontSize: 11, letterSpacing: 0.2 },
  pill: {
    paddingTop: 3,
    paddingBottom: 3,
    paddingLeft: 8,
    paddingRight: 10,
    borderRadius: 999,
    backgroundColor: colors.brandSoft,
  },
  pillText: { color: colors.brandDeep, fontFamily: fontFamily.semibold, fontSize: 12 },
  actions: { flexDirection: 'row' },
  action: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  name: { marginTop: -8, color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16 },
  lines: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19.6 },
  phone: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  makeDefault: { alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center' },
  makeDefaultText: {
    color: colors.textPrimary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    textDecorationLine: 'underline',
  },
  info: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoText: { flex: 1, color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 110,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 17, 17, 0.86)',
  },
});
