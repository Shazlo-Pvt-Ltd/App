import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { Button } from '../primitives/Button';
import { Text } from '../primitives/Text';
import { makeStyles } from '../theme';
import { spacing } from '../tokens';

export interface SessionErrorNoticeProps {
  /** No connection, rather than Shazlo being unable to answer. */
  offline: boolean;
  /** Starts the session again. */
  onRetry: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Shown when the session could not start (architecture section 9, `error`). Nobody knows who this is
 * then, and the phone may well hold a signed-in customer, so it never asks them to join or sign in:
 * it says what happened and offers Try again.
 */
export function SessionErrorNotice({ offline, onRetry, style }: SessionErrorNoticeProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  return (
    <View style={[styles.notice, style]}>
      <Text variant="title" accessibilityRole="header" style={styles.centered}>
        {t(offline ? 'sessionError.offlineTitle' : 'sessionError.title')}
      </Text>
      <Text variant="body" color="textSecondary" style={styles.centered}>
        {t(offline ? 'sessionError.offlineBody' : 'sessionError.body')}
      </Text>
      <Button label={t('common.retry')} variant="secondary" size="medium" hug onPress={onRetry} />
    </View>
  );
}

const useStyles = makeStyles(() => ({
  notice: { alignSelf: 'stretch', gap: spacing.sm },
  centered: { textAlign: 'center' },
}));
