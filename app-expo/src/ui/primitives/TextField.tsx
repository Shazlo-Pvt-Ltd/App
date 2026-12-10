import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { colors, MIN_TOUCH_TARGET_DP, radii, spacing, typography } from '../tokens';
import { Text } from './Text';

export interface TextFieldProps extends Pick<
  TextInputProps,
  | 'value'
  | 'onChangeText'
  | 'keyboardType'
  | 'autoComplete'
  | 'textContentType'
  | 'secureTextEntry'
  | 'editable'
  | 'autoCapitalize'
> {
  label: string;
  /** Shown under the field in the danger colour; the border turns the same colour. */
  error?: string;
}

/** A labelled text input. Does not auto-correct, and does not auto-capitalise unless asked (emails, passwords). */
export function TextField({ label, error, editable = true, autoCapitalize = 'none', ...input }: TextFieldProps) {
  return (
    <View style={styles.field}>
      <Text variant="label">{label}</Text>
      <TextInput
        {...input}
        editable={editable}
        accessibilityLabel={label}
        autoCapitalize={autoCapitalize}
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
