import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useTranslation } from '../lib/i18n';
import { accountAccess } from '../session/domain/session';
import { useRetrySession, useSessionState } from '../session/SessionProvider';
import { JoinGate, Screen, SessionErrorNotice, useColors, type IconName, type IoniconName } from '../ui';
import { useJoinSheet } from './JoinSheet';

/** The parts of the app that need an account. Each has its own line on the join gate. */
export type AccountArea = 'bag' | 'orders' | 'addresses' | 'checkout' | 'closets';

/** Kit icons where the kit has one; orders and checkout keep their Ionicons glyphs. */
const ICONS: Record<AccountArea, IconName | IoniconName> = {
  bag: 'bag',
  orders: 'receipt-outline',
  addresses: 'pin',
  checkout: 'card-outline',
  closets: 'bookmark',
};

/**
 * Wraps a route that needs an account (section 9, guest gating). A customer sees the screen; a
 * guest sees the join gate, whose Join Shazlo opens the Join Shazlo sheet and whose "I have an
 * account" opens Sign in; while the session is starting or changing identity, a loading state; when
 * it could not start, what happened and Try again. Core still enforces every rule: this only decides
 * what to show.
 */
export function RequireAccount({ area, children }: { area: AccountArea; children: ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const joinSheet = useJoinSheet();
  const c = useColors();
  const session = useSessionState();
  const retrySession = useRetrySession();
  const access = accountAccess(session);

  if (access === 'allowed') return <>{children}</>;

  if (access === 'waiting') {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={c.brand} accessibilityLabel={t('joinGate.loading')} />
        </View>
      </Screen>
    );
  }

  if (access === 'unavailable') {
    return (
      <Screen>
        <View style={styles.center}>
          <SessionErrorNotice
            offline={session.status === 'error' && session.failure === 'offline'}
            onRetry={retrySession}
          />
        </View>
      </Screen>
    );
  }

  return (
    <JoinGate
      icon={ICONS[area]}
      title={t(`joinGate.${area}.title`)}
      body={t(`joinGate.${area}.body`)}
      joinLabel={t('joinGate.joinShazlo')}
      signInLabel={t('joinGate.haveAccount')}
      onJoin={joinSheet.open}
      onSignIn={() => router.push('/sign-in')}
    />
  );
}

const styles = StyleSheet.create({ center: { flex: 1, alignItems: 'center', justifyContent: 'center' } });
