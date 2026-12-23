import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import type { DeleteAccountFailure, DeleteAccountInput, DeleteAccountOutcome } from '../../../session/accountActions';
import { useAccountActions, useSessionState } from '../../../session/SessionProvider';
import { Button, Dialog, Icon, makeStyles, Text, TextField } from '../../../ui';
import { CONTACT_EMAIL } from '../externalLinks';

export interface DeleteAccountScreenProps {
  /** Keep my account, a tap on the scrim, or Android's Back, while nothing is in flight. */
  onKeep: () => void;
  /** The account is gone and this phone has forgotten it; a fresh guest is starting behind. */
  onDeleted: () => void;
  /** Your orders, for someone whose open order stands in the way of deleting. */
  onOpenOrders: () => void;
}

/**
 * Where the dialog is:
 * - `confirm`: S-43 as drawn.
 * - `password`: an email account signs in again with its password before deleting (not designed,
 *   decision D12). A Google account goes straight to Google's account picker instead.
 * - `noMethod`: the app cannot sign this account in again, so it says where to write instead.
 * - `openOrders`: an order is on its way, or a return is being decided or refunded. Deleting would
 *   blank the name, phone and address needed for it, so the dialog says so and leads to the orders.
 */
type Step = { kind: 'confirm' } | { kind: 'password'; email: string } | { kind: 'noMethod' } | { kind: 'openOrders' };

/** A failure shown as a line above the buttons. A wrong password shows on the field instead. */
type FailureLine = Exclude<DeleteAccountFailure, 'wrong_password' | 'not_signed_in' | 'open_orders'>;

const CIRCLE_DP = 56;
const WARN_DP = 26;
const LOCK_DP = 15;

/**
 * S-43, the delete account dialog, drawn over Profile by a transparent-modal route. Delete my
 * account signs the person in again (Google's picker, or the password step) and then deletes. While
 * that is in flight nothing closes the dialog: not Keep, not the scrim, not Back. Each failure is
 * said in the dialog and nothing is retried by itself. The password stays in this component's state.
 */
export function DeleteAccountScreen({ onKeep, onDeleted, onOpenOrders }: DeleteAccountScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const actions = useAccountActions();
  const [step, setStep] = useState<Step>({ kind: 'confirm' });
  const [password, setPassword] = useState('');
  const [wrongPassword, setWrongPassword] = useState(false);
  const [failure, setFailure] = useState<FailureLine | null>(null);
  const [busy, setBusy] = useState(false);
  // The state above lags a frame behind a tap; this does not, so a double tap sends one attempt.
  const inFlight = useRef(false);

  // Back closes the dialog like Keep, and does nothing while a deletion is in flight. The route is
  // a transparent modal with no Modal of its own, so it has to stop Back itself.
  const onBack = useEffectEvent(() => {
    if (!inFlight.current) onKeep();
  });
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, []);

  // Only a customer opens this dialog, and with it over Profile the one way out of that customer is
  // Core refusing the identity (`revoked` or `account_deleted`), which it does once the account is
  // gone: after an attempt here whose answer was lost, say. The session has then signed it out and
  // is starting a fresh guest, so the dialog ends as after a deletion. An attempt in flight moves
  // the session through leaving itself and answers for itself, so this waits until none is.
  const status = useSessionState().status;
  const onAccountGone = useEffectEvent(() => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    onDeleted();
  });
  useEffect(() => {
    if (status !== 'customer' && !busy) onAccountGone();
  }, [status, busy]);

  async function run(input: DeleteAccountInput): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setWrongPassword(false);
    let result: DeleteAccountOutcome;
    try {
      result = await actions.deleteAccount(input);
    } catch {
      // deleteAccount answers every failure itself; this only keeps the dialog from staying stuck.
      result = { outcome: 'failed', failure: 'unknown' };
    }
    if (result.outcome === 'deleted') {
      // Stays busy: the route leaves for Welcome, and nothing here may be pressed again.
      onDeleted();
      return;
    }
    inFlight.current = false;
    setBusy(false);
    if (result.outcome === 'cancelled') return;
    fail(result.failure);
  }

  function fail(reason: DeleteAccountFailure): void {
    if (reason === 'open_orders') {
      setPassword('');
      setStep({ kind: 'openOrders' });
      return;
    }
    if (reason === 'wrong_password') {
      setPassword('');
      setWrongPassword(true);
      return;
    }
    // Only a customer reaches this dialog, so "not signed in" is something unexpected.
    setFailure(reason === 'not_signed_in' ? 'unknown' : reason);
  }

  /** The password step, once no order stands in the way: nobody types a password to be told to wait. */
  async function askPassword(email: string): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const block = await actions.deletionBlock();
    inFlight.current = false;
    setBusy(false);
    if (block === null) setStep({ kind: 'password', email });
    else fail(block);
  }

  function onDelete(): void {
    if (step.kind === 'password') {
      void run({ kind: 'password', password });
      return;
    }
    const method = actions.deletionMethod();
    setFailure(null);
    if (method === null) setStep({ kind: 'noMethod' });
    else if (method.kind === 'google') void run({ kind: 'google' });
    else void askPassword(method.email);
  }

  const title = t(
    step.kind === 'password'
      ? 'deleteAccount.passwordTitle'
      : step.kind === 'openOrders'
        ? 'deleteAccount.openOrdersTitle'
        : 'deleteAccount.title',
  );

  return (
    <Dialog onDismiss={onKeep} dismissable={!busy} accessibilityLabel={title} testID="delete-account">
      {step.kind === 'password' ? (
        <>
          <Text variant="pageTitle" accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.body}>
            {t('deleteAccount.passwordBody', { email: step.email })}
          </Text>
          <View style={styles.field}>
            <TextField
              label={t('deleteAccount.password')}
              value={password}
              onChangeText={(typed) => {
                setPassword(typed);
                setWrongPassword(false);
              }}
              secureTextEntry
              autoFocus
              autoComplete="current-password"
              textContentType="password"
              editable={!busy}
              error={wrongPassword ? t('deleteAccount.errors.wrong_password') : undefined}
            />
          </View>
        </>
      ) : (
        <>
          <View style={styles.circle}>
            <Icon name="warn" size={WARN_DP} color="dangerStrong" />
          </View>
          <Text variant="pageTitle" accessibilityRole="header" style={[styles.title, styles.titleUnderCircle]}>
            {title}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.body}>
            {step.kind === 'openOrders'
              ? t('deleteAccount.openOrdersBody', { email: CONTACT_EMAIL })
              : t('deleteAccount.body')}
          </Text>
          {step.kind === 'openOrders' ? null : step.kind === 'noMethod' ? (
            <Text
              variant="body"
              color="textPrimary"
              accessibilityLiveRegion="polite"
              style={styles.noMethod}
              testID="delete-account-no-method"
            >
              {t('deleteAccount.noMethod', { email: CONTACT_EMAIL })}
            </Text>
          ) : (
            <View style={styles.note}>
              <View style={styles.lock}>
                <Icon name="lock" size={LOCK_DP} color="textTertiary" />
              </View>
              <Text variant="caption" color="textTertiary" style={styles.noteText}>
                {t('deleteAccount.reauthNote')}
              </Text>
            </View>
          )}
        </>
      )}

      {failure ? (
        <Text
          variant="caption"
          color="danger"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={styles.failure}
          testID="delete-account-failure"
        >
          {failure === 'unknown'
            ? t('deleteAccount.errors.unknown', { email: CONTACT_EMAIL })
            : t(`deleteAccount.errors.${failure}`)}
        </Text>
      ) : null}

      {step.kind === 'openOrders' ? (
        <Button label={t('deleteAccount.seeOrders')} size="regular" onPress={onOpenOrders} style={styles.delete} />
      ) : step.kind === 'noMethod' ? null : (
        <Button
          label={t('deleteAccount.confirm')}
          variant="danger"
          size="regular"
          busy={busy}
          disabled={step.kind === 'password' && password === ''}
          accessibilityLabel={busy ? t('deleteAccount.deleting') : undefined}
          onPress={onDelete}
          style={failure ? styles.deleteAfterFailure : styles.delete}
        />
      )}
      <Button
        label={t('deleteAccount.keep')}
        variant="secondary"
        size="medium"
        disabled={busy}
        onPress={onKeep}
        style={step.kind === 'noMethod' ? styles.keepAlone : styles.keep}
      />
    </Dialog>
  );
}

// Gaps from S-43: circle 56, 16, title, 11, body, 11, the lock note, 19, Delete 54, 14, Keep 52.
const useStyles = makeStyles((c) => ({
  circle: {
    width: CIRCLE_DP,
    height: CIRCLE_DP,
    borderRadius: CIRCLE_DP / 2,
    backgroundColor: c.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The design's 22/700 title on a 1.2 line, with no tracking (S-43).
  title: { lineHeight: 26.4, letterSpacing: 0 },
  titleUnderCircle: { marginTop: 16 },
  body: { marginTop: 11 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, marginTop: 11 },
  // The design sets the lock 1 lower than the first line of the note.
  lock: { marginTop: 1 },
  noteText: { flex: 1, lineHeight: 18.2 },
  noMethod: { marginTop: 11 },
  field: { marginTop: 16 },
  failure: { marginTop: 19, lineHeight: 18.2 },
  delete: { marginTop: 19 },
  deleteAfterFailure: { marginTop: 12 },
  keep: { marginTop: 14 },
  keepAlone: { marginTop: 19 },
}));
