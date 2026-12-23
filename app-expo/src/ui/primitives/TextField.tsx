import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { Pressable, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { makeStyles, useColors, useScheme } from '../theme';
import { MIN_TOUCH_TARGET_DP, radii, typography } from '../tokens';
import { Icon } from './Icon';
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
  | 'multiline'
  | 'numberOfLines'
  | 'autoFocus'
  | 'selectTextOnFocus'
> {
  label: string;
  /** Shown under the field with a warning icon; the border turns rust. */
  error?: string;
  /** Grey help under the field ("At least 8 characters."), hidden while there is an error. */
  hint?: string;
  /** A password field with the design's show-password eye; this is what a screen reader says. */
  revealLabel?: string;
  /** A narrower field, such as Age (120). The label and messages keep the full width. */
  width?: number;
}

const FIELD_HEIGHT_DP = 46;
/**
 * The 46 field keeps the 48 touch target. Android widens a touch target only for a view group, never
 * for the input itself, so the slop sits on the view round the input, which focuses it when pressed.
 */
const FIELD_SLOP = { top: 1, bottom: 1 };
const TEXT_INSET_DP = 14;
const ERROR_ICON_DP = 15;
const EYE_DP = 22;
/** The eye's right edge sits 14 from the field's: a 48 box, 1 from the edge, centres a 22 icon there. */
const EYE_RIGHT_DP = TEXT_INSET_DP - (MIN_TOUCH_TARGET_DP - EYE_DP) / 2;

/**
 * The design screens' field (KIT-COMP FIELDS, S-06, S-07): a 14/600 label 5 above a 46 field with 10
 * corners, a 1px grey border and 15/400 text 14 in from the edge. An error turns the border 1.5px rust
 * and shows a warning row 8 below. Does not auto-correct, and does not auto-capitalise unless asked.
 */
export function TextField({
  label,
  error,
  hint,
  revealLabel,
  width,
  editable = true,
  autoCapitalize = 'none',
  secureTextEntry,
  multiline,
  ...input
}: TextFieldProps) {
  const styles = useStyles();
  const c = useColors();
  const dark = useScheme() === 'dark';
  const [revealed, setRevealed] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  return (
    <View>
      <Text variant="label" style={styles.label}>
        {label}
      </Text>
      {/* Only a touch in the slop lands here: the input and the eye take their own. Neither a screen
          reader nor a keyboard stops on it, so they still reach the input and the eye directly. */}
      <Pressable
        accessible={false}
        focusable={false}
        hitSlop={FIELD_SLOP}
        onPress={() => {
          if (editable) inputRef.current?.focus();
        }}
        style={width === undefined ? null : { width }}
      >
        <TextInput
          ref={inputRef}
          {...input}
          multiline={multiline}
          secureTextEntry={secureTextEntry && !revealed}
          editable={editable}
          accessibilityLabel={label}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          style={[
            styles.input,
            multiline ? styles.inputMultiline : null,
            error ? styles.inputError : null,
            revealLabel ? styles.inputWithEye : null,
          ]}
          placeholderTextColor={c.placeholder}
          // Android only, and only in dark: light keeps the native cursor. The selection box keeps the
          // system colour (a device check).
          cursorColor={dark ? c.textPrimary : undefined}
          selectionHandleColor={dark ? c.brand : undefined}
        />
        {revealLabel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealLabel}
            accessibilityState={{ selected: revealed }}
            onPress={() => setRevealed((shown) => !shown)}
            hitSlop={FIELD_SLOP}
            style={styles.eye}
          >
            {/* The kit has no eye-off glyph, so the pair stays on Ionicons. */}
            <Ionicons
              name={revealed ? 'eye-off-outline' : 'eye-outline'}
              size={EYE_DP}
              color={c.textPrimary}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          </Pressable>
        ) : null}
      </Pressable>
      {error ? (
        <View style={styles.message}>
          <Icon name="warn" size={ERROR_ICON_DP} color="dangerStrong" />
          <Text
            variant="bodySmall"
            color="danger"
            accessibilityRole="alert"
            testID={`error-${label}`}
            style={styles.messageText}
          >
            {error}
          </Text>
        </View>
      ) : hint ? (
        <Text variant="caption" color="textTertiary" style={styles.hint}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

// A design stroke is drawn inside the box without moving the text, while a border here pushes it in.
// So the padding is the 14 inset less the border, and the text stays put when an error thickens it.
// Dark: the field #1A1512 with a #4A3F37 border and paper text; an error border #E8875A.
const useStyles = makeStyles((c) => ({
  label: { marginBottom: 5 },
  input: {
    fontFamily: typography.body.fontFamily,
    fontSize: typography.body.fontSize,
    color: c.textPrimary,
    minHeight: FIELD_HEIGHT_DP,
    paddingVertical: 12,
    paddingHorizontal: TEXT_INSET_DP - 1,
    borderWidth: 1,
    borderColor: c.borderControl,
    borderRadius: radii.field,
    backgroundColor: c.card,
  },
  inputMultiline: { textAlignVertical: 'top' },
  inputError: { borderWidth: 1.5, borderColor: c.dangerStrong, paddingHorizontal: TEXT_INSET_DP - 1.5 },
  inputWithEye: { paddingRight: MIN_TOUCH_TARGET_DP },
  eye: {
    position: 'absolute',
    right: EYE_RIGHT_DP,
    top: 0,
    bottom: 0,
    width: MIN_TOUCH_TARGET_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  message: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  messageText: { flexShrink: 1 },
  hint: { marginTop: 8 },
}));
