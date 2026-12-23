import { TextInput, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { makeStyles, MIN_TOUCH_TARGET_DP, radii, spacing, typography, useColors, useScheme } from '../../../ui';

export interface EmailCredentialsProps {
  email: string;
  password: string;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
}

/** The test account for spike 2's email sign-in, typed on the phone and kept only in memory. */
export function EmailCredentials({ email, password, onEmailChange, onPasswordChange }: EmailCredentialsProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const dark = useScheme() === 'dark';
  // Android's own cursor and handles stay as they are in light; dark gives them paper and amber.
  const cursorColor = dark ? c.textPrimary : undefined;
  const selectionHandleColor = dark ? c.brand : undefined;
  return (
    <View style={styles.fields}>
      <TextInput
        style={styles.input}
        value={email}
        onChangeText={onEmailChange}
        placeholder={t('diagnostics.testEmail')}
        placeholderTextColor={c.textSecondary}
        cursorColor={cursorColor}
        selectionHandleColor={selectionHandleColor}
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
        placeholderTextColor={c.textSecondary}
        cursorColor={cursorColor}
        selectionHandleColor={selectionHandleColor}
        accessibilityLabel={t('diagnostics.testPassword')}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        secureTextEntry
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  fields: { marginTop: spacing.lg, gap: spacing.sm },
  input: {
    ...typography.body,
    color: c.textPrimary,
    minHeight: MIN_TOUCH_TARGET_DP,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radii.sm,
  },
}));
