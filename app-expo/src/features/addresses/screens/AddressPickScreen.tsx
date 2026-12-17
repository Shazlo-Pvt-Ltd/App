import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { ADDRESSES_MAX, useAddresses, type Address } from '../api/addresses';
import { phoneLine, placeLine, streetLine } from '../domain/addressLines';

export interface AddressPickScreenProps {
  /** The address on review now; it shows as chosen. */
  selectedId: string | null;
  onPick: (addressId: string) => void;
  onBack: () => void;
  onAdd: () => void;
}

const BACK_ICON_DP = 24;

/**
 * Delivery address, from "Change" on Review your order (decided 2026-12-17; there is no design
 * screen): the saved addresses as on Addresses, the one on review marked, tap one to deliver
 * there; and Add a new address. Editing and deleting stay on Addresses.
 */
export function AddressPickScreen({ selectedId, onPick, onBack, onAdd }: AddressPickScreenProps) {
  const { t } = useTranslation();
  const state = useAddresses();

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="address-pick-loading" />;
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
    return (
      <ScrollView contentContainerStyle={styles.content} accessibilityRole="radiogroup">
        {state.addresses.map((address) => (
          <Choice
            key={address.id}
            address={address}
            chosen={address.id === selectedId}
            onPress={() => onPick(address.id)}
          />
        ))}
      </ScrollView>
    );
  }

  const full = state.kind === 'ready' && state.addresses.length >= ADDRESSES_MAX;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('addressPick.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {t('addressPick.title')}
        </Text>
      </View>
      <View style={styles.body}>{body()}</View>
      {state.kind === 'ready' && !full ? (
        <View style={styles.footer}>
          <Button label={t('addresses.add')} icon="add" variant="secondary" onPress={onAdd} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function Choice({ address, chosen, onPress }: { address: Address; chosen: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={t('addressPick.choose', { name: address.recipientName, street: streetLine(address) })}
      accessibilityState={{ checked: chosen }}
      onPress={onPress}
      style={[styles.card, chosen ? styles.cardChosen : null]}
    >
      <View style={[styles.radio, chosen ? styles.radioOn : null]} />
      <View style={styles.text}>
        <View style={styles.labelRow}>
          <NativeText style={styles.label}>{t(`addresses.label.${address.label}`)}</NativeText>
          {address.isDefault ? (
            <View style={styles.pill}>
              <NativeText style={styles.pillText}>{t('addresses.default')}</NativeText>
            </View>
          ) : null}
        </View>
        <NativeText style={styles.name}>{address.recipientName}</NativeText>
        <NativeText style={styles.lines}>
          {streetLine(address)}
          {'\n'}
          {placeLine(address)}
        </NativeText>
        <NativeText style={styles.phone}>{phoneLine(address.phone)}</NativeText>
      </View>
    </Pressable>
  );
}

// The cards as on Addresses (12 corners, padded 16, 14 apart); the chosen one ringed 2dp in navy
// like the review's address, with a radio as on the review's way to pay.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12, paddingRight: 8, paddingLeft: 4 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  body: { flex: 1 },
  content: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  placeholder: { height: 150, margin: 16, borderRadius: 12, backgroundColor: colors.surface },
  card: {
    flexDirection: 'row',
    gap: 12,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  cardChosen: { padding: 15, borderWidth: 2, borderColor: colors.brand },
  radio: {
    marginTop: 2,
    width: 18,
    height: 18,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.borderControl,
  },
  radioOn: { borderWidth: 5, borderColor: colors.textPrimary },
  text: { flex: 1, gap: 4 },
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
  name: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16 },
  lines: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19.6 },
  phone: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
