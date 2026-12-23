import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import {
  Button,
  Checkbox,
  Chip,
  fontFamily,
  Icon,
  makeStyles,
  radii,
  ScreenHeader,
  Text,
  TextField,
} from '../../../ui';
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

const STATUS_ICON_DP = 14;
/** The checkbox's 48 touch target centres its 22 box, so the row starts 13 left of the box. */
const CHECKBOX_OVERHANG_DP = (48 - 22) / 2;
/** The default box's label starts 12 right of the box. */
const CHECKBOX_LABEL_GAP_DP = 12;

/**
 * New address / Edit address (S-33). The address comes from the list already loaded for Addresses,
 * since Core has no single-address query.
 *
 * Not in the design: the Home / Work / Other choice (agreed for P3), the field messages, and the line
 * under the default box when it cannot be unticked.
 */
export function AddressEditScreen({ addressId, onBack, onSaved }: AddressEditScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const state = useAddresses();

  function body(): ReactNode {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="address-loading" />;
    if (state.kind === 'failed') {
      return (
        <Message text={t(state.offline ? 'addressForm.offline' : 'addressForm.loadFailed')}>
          <Button label={t('addressForm.tryAgain')} variant="secondary" size="medium" onPress={state.retry} />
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
          <Button label={t('addressForm.back')} variant="secondary" size="medium" onPress={onBack} />
        </Message>
      );
    }
    return <AddressForm key={address.id} address={address} addressCount={state.addresses.length} onSaved={onSaved} />;
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader
        title={t(addressId === null ? 'addressForm.newTitle' : 'addressForm.editTitle')}
        titleVariant="headlineSmall"
        onBack={onBack}
      />
      <View style={styles.body}>{body()}</View>
    </SafeAreaView>
  );
}

function Message({ text, children }: { text: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.message}>
      <Text color="textSecondary" style={styles.centered}>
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
  const styles = useStyles();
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
        <View>
          <Text variant="label" style={styles.saveAs}>
            {t('addressForm.saveAs')}
          </Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {ADDRESS_LABELS.map((label) => (
              <Chip
                key={label}
                label={t(`addresses.label.${label}`)}
                kind={draft.label === label ? 'selected' : 'default'}
                role="radio"
                disabled={busy}
                onPress={() => set('label', label)}
              />
            ))}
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
            <Text style={styles.defaultLabel}>{t('addressForm.makeDefault')}</Text>
          </View>
          {defaultLocked ? (
            <Text variant="caption" color="textTertiary" style={styles.defaultNote}>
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
  const styles = useStyles();
  if (serviceability === 'unknown') return null;
  if (serviceability === 'checking') {
    return (
      <NativeText style={[styles.status, styles.statusText]} accessibilityLiveRegion="polite">
        {t('addressForm.checking')}
      </NativeText>
    );
  }
  const delivers = serviceability === 'yes';
  return (
    <View style={[styles.status, styles.statusRow]} accessibilityLiveRegion="polite" testID="delivery-line">
      <Icon name={delivers ? 'check' : 'info'} size={STATUS_ICON_DP} color={delivers ? 'textBrand' : 'textSecondary'} />
      <NativeText style={[styles.statusText, delivers ? styles.delivers : null]}>
        {t(delivers ? 'addressForm.delivers' : 'addressForm.noDelivery')}
      </NativeText>
    </View>
  );
}

// As in S-33, measured from the top of the safe area: the header ends at 58 and the first label sits
// at 72; 16 from a field to the next label, and 13 between the two fields of a row. The delivery line
// sits 8 under the pincode field, its tick and text navy and 4 apart; the next label follows 13 below
// it, as drawn. The default box sits at x16 in its 48 touch target, its label 12 to the right. The
// footer has no line and keeps Save address 24 above the bottom.
// Dark (S-33): the kit fields, chips and checkbox; the delivery line in textBrand (paper).
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flex: 1 },
  content: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 16, gap: 16 },
  row: { flexDirection: 'row', gap: 13 },
  cell: { flex: 1, minWidth: 0 },
  status: { marginTop: 8, marginBottom: -3 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statusText: {
    flexShrink: 1,
    color: c.textTertiary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 17,
  },
  delivers: { color: c.textBrand },
  saveAs: { marginBottom: 5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  defaultRow: { flexDirection: 'row', alignItems: 'center', marginLeft: -CHECKBOX_OVERHANG_DP },
  defaultLabel: { flexShrink: 1, marginLeft: CHECKBOX_LABEL_GAP_DP - CHECKBOX_OVERHANG_DP },
  // Lined up with the box's label.
  defaultNote: { marginLeft: 22 + CHECKBOX_LABEL_GAP_DP },
  placeholder: { height: 300, margin: 16, borderRadius: radii.md, backgroundColor: c.surface },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 24, gap: 8 },
}));
