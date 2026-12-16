import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { colors, MIN_TOUCH_TARGET_DP, radii, typography } from '../tokens';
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
  | 'placeholder'
  | 'maxLength'
> {
  label: string;
  /** Shown under the field with a warning icon; the border turns the same colour. */
  error?: string;
  /** Grey help under the field ("At least 8 characters."), hidden while there is an error. */
  hint?: string;
  /** A password field with the design's show-password eye; this is what a screen reader says. */
  revealLabel?: string;
}

const INPUT_HEIGHT_DP = 48;
const ERROR_ICON_DP = 14;
const EYE_DP = 24;

/**
 * The design screens' field: a 13/600 label above a 48dp input with a 1dp grey border and 12dp
 * corners. Does not auto-correct, and does not auto-capitalise unless asked (emails, passwords).
 */
export function TextField({
  label,
  error,
  hint,
  revealLabel,
  editable = true,
  autoCapitalize = 'none',
  secureTextEntry,
  ...input
}: TextFieldProps) {
  const [revealed, setRevealed] = useState(false);
  return (
    <View style={styles.field}>
      <Text variant="label">{label}</Text>
      <View>
        <TextInput
          {...input}
          secureTextEntry={secureTextEntry && !revealed}
          editable={editable}
          accessibilityLabel={label}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          style={[styles.input, revealLabel ? styles.inputWithEye : null, error ? styles.inputError : null]}
          placeholderTextColor={colors.placeholder}
        />
        {revealLabel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealLabel}
            accessibilityState={{ selected: revealed }}
            onPress={() => setRevealed((shown) => !shown)}
            style={styles.eye}
          >
            <Ionicons name={revealed ? 'eye-off-outline' : 'eye-outline'} size={EYE_DP} color={colors.textPrimary} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <View style={styles.message}>
          <Ionicons name="warning-outline" size={ERROR_ICON_DP} color={colors.danger} accessibilityElementsHidden />
          <Text variant="caption" color="danger" accessibilityRole="alert" testID={`error-${label}`}>
            {error}
          </Text>
        </View>
      ) : hint ? (
        <Text variant="caption" color="textTertiary">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  input: {
    fontFamily: typography.body.fontFamily,
    fontSize: typography.body.fontSize,
    color: colors.textPrimary,
    minHeight: INPUT_HEIGHT_DP,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.borderControl,
    borderRadius: radii.md,
    backgroundColor: colors.background,
  },
  inputWithEye: { paddingRight: MIN_TOUCH_TARGET_DP },
  inputError: { borderColor: colors.danger },
  eye: {
    position: 'absolute',
    right: 2,
    top: 0,
    bottom: 0,
    width: MIN_TOUCH_TARGET_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  message: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
