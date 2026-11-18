import { useQuery } from '@apollo/client/react';
import { StyleSheet, View } from 'react-native';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { env } from '../../../lib/env';
import { useTranslation } from '../../../lib/i18n';
import { Button, Screen, spacing, Text } from '../../../ui';
import { DIAGNOSTICS_QUERY } from '../api/diagnostics';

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
 * Development and preview only. Proves the build reaches Core: the first check to run on a
 * phone once a development build is installed (P0 spike 2).
 */
export function DiagnosticsScreen() {
  const { t } = useTranslation();
  const settings = env();
  const { data, error, loading, refetch } = useQuery(DIAGNOSTICS_QUERY, { fetchPolicy: 'network-only' });
  const failure = error ? toAppError(error) : undefined;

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
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { marginTop: spacing.lg },
  retry: { marginTop: spacing.xl },
});
