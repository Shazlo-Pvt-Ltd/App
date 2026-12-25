import { useState } from 'react';
import { Modal } from 'react-native';

import { PREF_KEYS, type Prefs } from '../infrastructure/storage/prefs';
import { useTranslation } from '../lib/i18n';
import { Button, Dialog, makeStyles, spacing, Text } from '../ui';

/**
 * The one-time notice for a phone that had the app before this one (architecture section 13): its
 * accounts and their data are not carried over. Owed while `legacy.noticePending` is set, which the
 * cleanup does when it finds the old app's data; reading it here ends that, so it shows until the
 * person has seen it once. A tap beside the card does not close it.
 */
export function LegacyNotice({ prefs }: { prefs: Prefs }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const [owed, setOwed] = useState(() => prefs.getBoolean(PREF_KEYS.legacyNoticePending));

  if (!owed) return null;

  function dismiss(): void {
    prefs.remove(PREF_KEYS.legacyNoticePending);
    setOwed(false);
  }

  return (
    <Modal transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={dismiss}>
      <Dialog
        onDismiss={dismiss}
        dismissable={false}
        accessibilityLabel={t('legacyNotice.title')}
        testID="legacy-notice"
      >
        <Text variant="title" accessibilityRole="header" style={styles.centered}>
          {t('legacyNotice.title')}
        </Text>
        <Text variant="body" color="textSecondary" style={[styles.centered, styles.body]}>
          {t('legacyNotice.body')}
        </Text>
        <Button label={t('legacyNotice.button')} onPress={dismiss} style={styles.button} />
      </Dialog>
    </Modal>
  );
}

const useStyles = makeStyles(() => ({
  centered: { textAlign: 'center' },
  body: { marginTop: spacing.sm },
  button: { marginTop: spacing.xl },
}));
