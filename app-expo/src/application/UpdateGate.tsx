import { useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { BackHandler, Linking, Modal, ScrollView } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useTranslation } from '../lib/i18n';
import { Button, makeStyles, Text } from '../ui';
import type { UpdateCheck } from './updateCheck';

/** The live app's package. Development and preview builds are not on Play, so they point here too. */
export const PLAY_PACKAGE = 'com.shazlo.mobile';

/** The Play Store app, or its website on a phone without it. False when neither opens. */
async function openStore(): Promise<boolean> {
  for (const url of [
    `market://details?id=${PLAY_PACKAGE}`,
    `https://play.google.com/store/apps/details?id=${PLAY_PACKAGE}`,
  ]) {
    try {
      await Linking.openURL(url);
      return true;
    } catch {
      // Try the next one.
    }
  }
  return false;
}

/**
 * Covers the whole app while Core says this version is too old. The app stays mounted underneath, so
 * an order being placed still finishes and an update keeps everything. There is no way past the
 * screen: Android's Back leaves the app.
 */
export function UpdateGate({
  check,
  children,
}: {
  check: Pick<UpdateCheck, 'subscribe' | 'getSnapshot'>;
  children: ReactNode;
}) {
  const styles = useStyles();
  const { t } = useTranslation();
  const insets = useContext(SafeAreaInsetsContext);
  const required = useSyncExternalStore(check.subscribe, check.getSnapshot);
  const [failed, setFailed] = useState(false);

  async function update(): Promise<void> {
    setFailed(!(await openStore()));
  }

  return (
    <>
      {children}
      <Modal
        visible={required}
        animationType="none"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => BackHandler.exitApp()}
      >
        <ScrollView
          style={styles.root}
          contentContainerStyle={[
            styles.content,
            { paddingTop: (insets?.top ?? 0) + PADDING_DP, paddingBottom: (insets?.bottom ?? 0) + PADDING_DP },
          ]}
          testID="update-gate"
        >
          <Text variant="title" accessibilityRole="header" style={styles.centered}>
            {t('update.title')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('update.body')}
          </Text>
          <Button label={t('update.button')} onPress={() => void update()} style={styles.button} />
          {failed ? (
            <Text variant="bodySmall" color="danger" accessibilityRole="alert" style={styles.centered}>
              {t('update.storeFailed')}
            </Text>
          ) : null}
        </ScrollView>
      </Modal>
    </>
  );
}

const PADDING_DP = 24;

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  content: { flexGrow: 1, justifyContent: 'center', gap: 12, paddingHorizontal: PADDING_DP },
  centered: { textAlign: 'center' },
  button: { marginTop: 12 },
}));
