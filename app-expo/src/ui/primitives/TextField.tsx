import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { colors, MIN_TOUCH_TARGET_DP, radii, spacing, typography } from '../tokens';
import { Text } from './Text';

export interface TextFieldProps extends Pick<
  TextInputProps,
  'value' | 'onChangeText' | 'keyboardType' | 'autoComplete' | 'textContentType' | 'secureTextEntry' | 'editable'
> {
  label: string;
  /** Shown under the field in the danger colour; the border turns the same colour. */
  error?: string;
}

/** A labelled text input. Never auto-capitalises or auto-corrects: it is used for emails and passwords. */
export function TextField({ label, error, editable = true, ...input }: TextFieldProps) {
  return (
    <View style={styles.field}>
      <Text variant="label">{label}</Text>
      <TextInput
        {...input}
        editable={editable}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, error ? styles.inputError : null]}
        placeholderTextColor={colors.textSecondary}
      />
      {error ? (
        <Text variant="caption" color="danger" accessibilityRole="alert" testID={`error-${label}`}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  input: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: MIN_TOUCH_TARGET_DP,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
  },
  inputError: { borderColor: colors.danger },
});
