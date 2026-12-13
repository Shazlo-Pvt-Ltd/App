import { StyleSheet, TextInput, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { colors, MIN_TOUCH_TARGET_DP, radii, spacing, typography } from '../../../ui';

export interface EmailCredentialsProps {
  email: string;
  password: string;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
}

/** The test account for spike 2's email sign-in, typed on the phone and kept only in memory. */
export function EmailCredentials({ email, password, onEmailChange, onPasswordChange }: EmailCredentialsProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.fields}>
      <TextInput
        style={styles.input}
        value={email}
        onChangeText={onEmailChange}
        placeholder={t('diagnostics.testEmail')}
        placeholderTextColor={colors.textSecondary}
        accessibilityLabel={t('diagnostics.testEmail')}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        keyboardType="email-address"
      />
      <TextInput
        style={styles.input}
        value={password}
        onChangeText={onPasswordChange}
        placeholder={t('diagnostics.testPassword')}
        placeholderTextColor={colors.textSecondary}
        accessibilityLabel={t('diagnostics.testPassword')}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        secureTextEntry
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { marginTop: spacing.lg, gap: spacing.sm },
  input: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: MIN_TOUCH_TARGET_DP,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
  },
});
