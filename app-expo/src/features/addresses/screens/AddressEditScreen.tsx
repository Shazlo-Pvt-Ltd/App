import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { Button, Checkbox, colors, fontFamily, Text, TextField } from '../../../ui';
import { ADDRESSES_MAX, useAddressSave, useAddresses, useServiceability, type Address } from '../api/addresses';
import {
  ADDRESS_LABELS,
  checkDraft,
  draftFrom,
  isPincode,
  newDraft,
  problemsFromCore,
  toInput,
  type AddressDraft,
  type DraftField,
  type FieldProblems,
} from '../domain/addressForm';

export interface AddressEditScreenProps {
  /** The address to edit, or null for a new one. */
  addressId: string | null;
  onBack: () => void;
  /** Saved, and the list is fresh again. */
  onSaved: () => void;
}

const BACK_ICON_DP = 24;
const STATUS_ICON_DP = 14;

/**
 * New address / Edit address (design screen "AddressForm"). The address comes from the list already
 * loaded for Addresses, since Core has no single-address query.
 *
 * Not in the design: the Home / Work / Other choice (agreed for P3), the field messages, and the line
 * under the default box when it cannot be unticked.
 */
export function AddressEditScreen({ addressId, onBack, onSaved }: AddressEditScreenProps) {
  const { t } = useTranslation();
  const state = useAddresses();

  function body(): ReactNode {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="address-loading" />;
    if (state.kind === 'failed') {
      return (
        <Message text={t(state.offline ? 'addressForm.offline' : 'addressForm.loadFailed')}>
          <Button label={t('addressForm.tryAgain')} variant="secondary" onPress={state.retry} />
        </Message>
      );
    }
    if (addressId === null) {
      return <AddressForm key="new" address={null} addressCount={state.addresses.length} onSaved={onSaved} />;
    }
    const address = state.addresses.find((saved) => saved.id === addressId);
    if (!address) {
      return (
        <Message text={t('addressForm.gone')}>
          <Button label={t('addressForm.back')} variant="secondary" onPress={onBack} />
        </Message>
      );
    }
    return <AddressForm key={address.id} address={address} addressCount={state.addresses.length} onSaved={onSaved} />;
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('addressForm.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {t(addressId === null ? 'addressForm.newTitle' : 'addressForm.editTitle')}
        </Text>
      </View>
      <View style={styles.body}>{body()}</View>
    </SafeAreaView>
  );
}

function Message({ text, children }: { text: string; children: ReactNode }) {
  return (
    <View style={styles.message}>
      <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {children}
    </View>
  );
}

function AddressForm({
  address,
  addressCount,
  onSaved,
}: {
  address: Address | null;
  addressCount: number;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const save = useAddressSave();
  // Core makes a first address the default, and has no way to leave someone without one: the box
  // stays ticked for both.
  const defaultLocked = address ? address.isDefault : addressCount === 0;
  // Read once: the list is asked for again after saving, and must not reset what was typed.
  const [draft, setDraft] = useState<AddressDraft>(() => (address ? draftFrom(address) : newDraft(defaultLocked)));
  /** Field messages show from the first Save on, and follow the typing after that. */
  const [checked, setChecked] = useState(false);
  const [refused, setRefused] = useState<FieldProblems>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const serviceability = useServiceability(isPincode(draft.pincode) ? draft.pincode.trim() : null);

  const problems: FieldProblems = checked ? { ...refused, ...checkDraft(draft) } : {};

  function set<K extends keyof AddressDraft>(field: K, value: AddressDraft[K]): void {
    setDraft((current) => ({ ...current, [field]: value }));
    setRefused(({ [field as DraftField]: _changed, ...rest }) => rest);
  }

  function errorFor(field: DraftField): string | undefined {
    const problem = problems[field];
    if (!problem) return undefined;
    return problem.kind === 'tooLong'
      ? t('addressForm.error.tooLong', { max: problem.max })
      : t(`addressForm.error.${problem.kind}`);
  }

  async function submit(): Promise<void> {
    setChecked(true);
    setRefused({});
    setMessage(null);
    if (Object.keys(checkDraft(draft)).length > 0) {
      setMessage(t('addressForm.fixFields'));
      return;
    }
    setBusy(true);
    try {
      await save(toInput(draft, address?.id ?? null));
      onSaved();
    } catch (error) {
      setBusy(false);
      const { kind, code, extra } = (error ?? {}) as Partial<AppError>;
      if (code === 'validation_error') {
        setRefused(problemsFromCore(extra?.fields));
        setMessage(t('addressForm.fixFields'));
      } else if (code === 'address_limit_reached') {
        setMessage(t('addressForm.limit', { max: ADDRESSES_MAX }));
      } else if (code === 'not_found') {
        setMessage(t('addressForm.gone'));
      } else if (kind === 'network') {
        // A new address is never resent, so a lost answer may still have saved it.
        setMessage(t(address ? 'addressForm.offline' : 'addressForm.createLost'));
      } else {
        setMessage(t('addressForm.failed'));
      }
    }
  }

  const pincodeError = errorFor('pincode');

  return (
    <KeyboardAvoidingView style={styles.body} behavior="padding">
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TextField
          label={t('addressForm.name')}
          value={draft.recipientName}
          onChangeText={(value) => set('recipientName', value)}
          autoCapitalize="words"
          autoComplete="name"
          textContentType="name"
          editable={!busy}
          error={errorFor('recipientName')}
        />
        <View style={styles.row}>
          <View style={styles.cell}>
            <TextField
              label={t('addressForm.phone')}
              value={draft.phone}
              onChangeText={(value) => set('phone', value)}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              editable={!busy}
              error={errorFor('phone')}
            />
          </View>
          <View style={styles.cell}>
            <TextField
              label={t('addressForm.pincode')}
              value={draft.pincode}
              onChangeText={(value) => set('pincode', value)}
              keyboardType="number-pad"
              maxLength={6}
              autoComplete="postal-code"
              textContentType="postalCode"
              editable={!busy}
              error={pincodeError}
            />
            {pincodeError ? null : <DeliveryLine serviceability={serviceability} />}
          </View>
        </View>
        <TextField
          label={t('addressForm.line1')}
          value={draft.line1}
          onChangeText={(value) => set('line1', value)}
          autoCapitalize="words"
          editable={!busy}
          error={errorFor('line1')}
        />
        <TextField
          label={t('addressForm.line2')}
          placeholder={t('addressForm.line2Placeholder')}
          value={draft.line2}
          onChangeText={(value) => set('line2', value)}
          autoCapitalize="words"
          editable={!busy}
          error={errorFor('line2')}
        />
        <TextField
          label={t('addressForm.landmark')}
          value={draft.landmark}
          onChangeText={(value) => set('landmark', value)}
          autoCapitalize="words"
          editable={!busy}
          error={errorFor('landmark')}
        />
        <View style={styles.row}>
          <View style={styles.cell}>
            <TextField
              label={t('addressForm.city')}
              value={draft.city}
              onChangeText={(value) => set('city', value)}
              autoCapitalize="words"
              editable={!busy}
              error={errorFor('city')}
            />
          </View>
          <View style={styles.cell}>
            <TextField
              label={t('addressForm.state')}
              value={draft.state}
              onChangeText={(value) => set('state', value)}
              autoCapitalize="words"
              editable={!busy}
              error={errorFor('state')}
            />
          </View>
        </View>
        <View style={styles.labels}>
          <Text variant="label">{t('addressForm.saveAs')}</Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {ADDRESS_LABELS.map((label) => {
              const selected = draft.label === label;
              return (
                <Pressable
                  key={label}
                  accessibilityRole="radio"
                  accessibilityLabel={t(`addresses.label.${label}`)}
                  accessibilityState={{ checked: selected, disabled: busy }}
                  disabled={busy}
                  onPress={() => set('label', label)}
                  hitSlop={4}
                  style={[styles.chip, selected ? styles.chipSelected : null]}
                >
                  <NativeText style={[styles.chipText, selected ? styles.chipTextSelected : null]}>
                    {t(`addresses.label.${label}`)}
                  </NativeText>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View>
          <View style={styles.defaultRow}>
            <Checkbox
              checked={draft.isDefault}
              onChange={(value) => set('isDefault', value)}
              accessibilityLabel={t('addressForm.makeDefault')}
              disabled={busy || defaultLocked}
            />
            <Text variant="body">{t('addressForm.makeDefault')}</Text>
          </View>
          {defaultLocked ? (
            <Text variant="caption" color="textTertiary">
              {t(address ? 'addressForm.defaultAlready' : 'addressForm.defaultFirst')}
            </Text>
          ) : null}
        </View>
      </ScrollView>
      <View style={styles.footer}>
        {message ? (
          <Text variant="caption" color="danger" accessibilityRole="alert" style={styles.centered}>
            {message}
          </Text>
        ) : null}
        <Button label={t('addressForm.save')} busy={busy} disabled={busy} onPress={() => void submit()} />
      </View>
    </KeyboardAvoidingView>
  );
}

/** Under the pincode: whether we deliver there. Saving is allowed either way. */
function DeliveryLine({ serviceability }: { serviceability: ReturnType<typeof useServiceability> }) {
  const { t } = useTranslation();
  if (serviceability === 'unknown') return null;
  if (serviceability === 'checking') {
    return (
      <Text variant="caption" color="textTertiary" style={styles.status} accessibilityLiveRegion="polite">
        {t('addressForm.checking')}
      </Text>
    );
  }
  const delivers = serviceability === 'yes';
  return (
    <View style={styles.statusRow} accessibilityLiveRegion="polite">
      <Ionicons
        name={delivers ? 'checkmark' : 'alert-circle-outline'}
        size={STATUS_ICON_DP}
        color={delivers ? colors.brandDeep : colors.textSecondary}
      />
      <NativeText style={[styles.statusText, delivers ? styles.delivers : null]}>
        {t(delivers ? 'addressForm.delivers' : 'addressForm.noDelivery')}
      </NativeText>
    </View>
  );
}

// As in the screen: the header padded 12 8 0 4 with a 48 back button and the title at 24/600; the
// form padded 12 16 16 with 14 between fields and 12 between the two of a row; the delivery line
// 13 in deep navy; the footer padded 12 16 24 over a 1dp line, its button navy.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12, paddingRight: 8, paddingLeft: 4 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  body: { flex: 1 },
  content: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  row: { flexDirection: 'row', gap: 12 },
  cell: { flex: 1, minWidth: 0, gap: 6 },
  status: { marginTop: -2 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statusText: { flex: 1, color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 13 },
  delivers: { color: colors.brandDeep },
  labels: { gap: 8 },
  chips: { flexDirection: 'row', gap: 8 },
  chip: {
    minHeight: 40,
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderControl,
    backgroundColor: colors.background,
  },
  chipSelected: { borderColor: colors.brand, backgroundColor: colors.brand },
  chipText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  chipTextSelected: { color: colors.textOnBrand },
  defaultRow: { flexDirection: 'row', alignItems: 'center', marginLeft: -13 },
  placeholder: { height: 300, margin: 16, borderRadius: 12, backgroundColor: colors.surface },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
