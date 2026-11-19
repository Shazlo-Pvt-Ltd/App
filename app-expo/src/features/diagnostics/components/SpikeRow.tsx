import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { Button, spacing, Text } from '../../../ui';

type SpikeState =
  { kind: 'idle' } | { kind: 'running' } | { kind: 'passed'; detail: string } | { kind: 'failed'; detail: string };

/** Core's code (and auth reason) for a server answer; the message for anything else. */
function failureDetail(error: unknown): string {
  if (error instanceof AppError || CombinedGraphQLErrors.is(error) || ServerError.is(error)) {
    const appError = toAppError(error);
    return [appError.kind, appError.code, appError.authReason].filter(Boolean).join(' / ');
  }
  return error instanceof Error ? error.message : String(error);
}

/** One device spike: a button, then its result to read off the screen. */
export function SpikeRow({ label, run }: { label: string; run: () => Promise<string> }) {
  const { t } = useTranslation();
  const [state, setState] = useState<SpikeState>({ kind: 'idle' });

  const start = () => {
    setState({ kind: 'running' });
    run().then(
      (detail) => setState({ kind: 'passed', detail }),
      (error: unknown) => setState({ kind: 'failed', detail: failureDetail(error) }),
    );
  };

  return (
    <View style={styles.row}>
      <Text variant="body">{label}</Text>
      {state.kind === 'running' && (
        <Text variant="caption" color="textSecondary">
          {t('diagnostics.checking')}
        </Text>
      )}
      {(state.kind === 'passed' || state.kind === 'failed') && (
        <Text variant="caption" color={state.kind === 'passed' ? 'success' : 'danger'} selectable>
          {t(state.kind === 'passed' ? 'diagnostics.passed' : 'diagnostics.failed', { detail: state.detail })}
        </Text>
      )}
      <View style={styles.button}>
        <Button label={t('diagnostics.run')} onPress={start} disabled={state.kind === 'running'} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { marginTop: spacing.lg },
  button: { marginTop: spacing.sm },
});
