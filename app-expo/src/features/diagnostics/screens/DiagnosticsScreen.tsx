import { useApolloClient, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { createAuthPort } from '../../../infrastructure/firebase/firebase';
import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { expoUserDbPlatform } from '../../../infrastructure/storage/userDbPlatform';
import { env } from '../../../lib/env';
import { useTranslation } from '../../../lib/i18n';
import { Button, Screen, spacing, Text } from '../../../ui';
import { DIAGNOSTICS_QUERY } from '../api/diagnostics';
import { EmailCredentials } from '../components/EmailCredentials';
import { SpikeRow } from '../components/SpikeRow';
import { SwipeTestCard } from '../components/SwipeTestCard';
import {
  appCheckSpike,
  emailSessionSpike,
  errorStatusSpike,
  googleSessionSpike,
  guestSessionSpike,
  snapshotRestoreSpike,
  snapshotSaveSpike,
  sqlcipherSpike,
  tokenRefreshSpike,
} from '../spikes';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text variant="caption" color="textSecondary">
        {label}
      </Text>
      <Text variant="body" selectable>
        {value}
      </Text>
    </View>
  );
}

/**
 * Development and preview only. Proves the build reaches Core, then runs the P0 device spikes
 * (section 17) one button at a time on the reference phone.
 */
export function DiagnosticsScreen() {
  const { t } = useTranslation();
  const settings = env();
  const { data, error, loading, refetch } = useQuery(DIAGNOSTICS_QUERY, { fetchPolicy: 'network-only' });
  const failure = error ? toAppError(error) : undefined;
  const client = useApolloClient();
  const [auth] = useState(createAuthPort);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  return (
    <Screen scroll>
      <Text variant="title" accessibilityRole="header">
        {t('diagnostics.title')}
      </Text>
      <Row label={t('diagnostics.variant')} value={settings.variant} />
      <Row label={t('diagnostics.core')} value={settings.graphqlUrl} />
      <Row label={t('diagnostics.appVersion')} value={settings.appVersion} />
      {loading && <Row label={t('diagnostics.status')} value={t('diagnostics.checking')} />}
      {data && (
        <>
          <Row label={t('diagnostics.status')} value={t('diagnostics.reachable')} />
          <Row label={t('diagnostics.serverVersion')} value={data.serverVersion} />
          <Row label={t('diagnostics.signInMethods')} value={data.publicConfig.signInMethods.join(', ')} />
        </>
      )}
      {failure && (
        <>
          <Row label={t('diagnostics.status')} value={t('diagnostics.unreachable')} />
          <Row label={t('diagnostics.error')} value={`${failure.kind} / ${failure.code}`} />
          <View style={styles.retry}>
            <Button label={t('common.retry')} onPress={() => void refetch()} />
          </View>
        </>
      )}

      <Text variant="heading" accessibilityRole="header" style={styles.section}>
        {t('diagnostics.spikes')}
      </Text>
      <SpikeRow label={t('diagnostics.spikeGuest')} run={() => guestSessionSpike(client)} />
      <SpikeRow label={t('diagnostics.spikeGoogle')} run={() => googleSessionSpike(client)} />
      <EmailCredentials email={email} password={password} onEmailChange={setEmail} onPasswordChange={setPassword} />
      <SpikeRow label={t('diagnostics.spikeEmail')} run={() => emailSessionSpike(client, email, password)} />
      <SpikeRow label={t('diagnostics.spikeAppCheck')} run={() => appCheckSpike(auth)} />
      <SpikeRow label={t('diagnostics.spikeSqlcipher')} run={() => sqlcipherSpike(expoUserDbPlatform)} />
      <SpikeRow label={t('diagnostics.spikeSnapshotSave')} run={() => snapshotSaveSpike(client, expoUserDbPlatform)} />
      <SpikeRow label={t('diagnostics.spikeSnapshotRestore')} run={() => snapshotRestoreSpike(expoUserDbPlatform)} />
      <SpikeRow label={t('diagnostics.spikeErrorStatus')} run={() => errorStatusSpike(settings.graphqlUrl)} />
      <SpikeRow label={t('diagnostics.spikeTokenRefresh')} run={() => tokenRefreshSpike(auth, client)} />
      <Text variant="body" style={styles.section}>
        {t('diagnostics.spikeSwipe')}
      </Text>
      <SwipeTestCard />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { marginTop: spacing.lg },
  retry: { marginTop: spacing.xl },
  section: { marginTop: spacing.xl },
});
