import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useAccountActions, useSessionState } from '../../../session/SessionProvider';
import { Button, Screen, spacing, Text } from '../../../ui';

export interface ProfileScreenProps {
  /** A guest chose to sign in to an account. */
  onSignIn: () => void;
}

/**
 * The account entry point. Only the sign-in and sign-out controls are built here; the name, the
 * email and the list of orders, addresses and help come with the screens they open.
 */
export function ProfileScreen({ onSignIn }: ProfileScreenProps) {
  const { t } = useTranslation();
  const session = useSessionState();
  const actions = useAccountActions();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await actions.signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <Screen>
      <View style={styles.body}>
        <Text variant="title" accessibilityRole="header">
          {t('screens.profile')}
        </Text>
        {session.status === 'guest' ? <Button label={t('profile.signIn')} onPress={onSignIn} /> : null}
        {session.status === 'customer' || session.status === 'leaving' ? (
          <Button
            label={t('profile.signOut')}
            variant="secondary"
            busy={signingOut}
            disabled={session.status === 'leaving'}
            onPress={() => void signOut()}
          />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: spacing.lg } });
