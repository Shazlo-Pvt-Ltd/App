import type { ReactNode } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import type { SignUpGender } from '../../../session/signUpActions';
import { Checkbox, Icon, makeStyles, MIN_TOUCH_TARGET_DP, radii, Text, TextField, typography } from '../../../ui';
import { PRIVACY_URL, TERMS_URL } from '../signUpMessages';

/** The design's header logo: the wordmark, 100x29 at (145, 32) on Sign in (S-06), centred. */
const LOGO = require('../../../../assets/design/logo.png') as number;
const LOGO_WIDTH_DP = 100;
const LOGO_HEIGHT_DP = 29;
const LOGO_TOP_DP = 32;
const BACK_ICON_DP = 24;

/** Sign in's back box: 40 square at (8, 24), so the 24 chevron sits at (16, 32). */
const LOGO_BACK_TOP_DP = 24;

/** The pushed pages' back box: 40 square at (8, 18), with a 48 touch target. */
const BACK_BOX_DP = 40;
const BACK_BOX_X_DP = 8;
const BACK_BOX_TOP_DP = 18;
const BACK_BOX_SLOP = (MIN_TOUCH_TARGET_DP - BACK_BOX_DP) / 2;
const HEADER_TITLE_TOP_DP = 22;
const HEADER_TITLE_RIGHT_DP = 16;

/** The Age field (S-07): 120 wide, up to three digits (the app takes 13 to 120). */
const AGE_FIELD_WIDTH_DP = 120;
const AGE_MAX_DIGITS = 3;
/** The 46 gender choices keep the 48 touch target, like the text fields. */
const CHOICE_SLOP = { top: 1, bottom: 1 };
/** A link on its own line reaches 44 high for touch, around its 15/400 text (S-06). */
const LINK_HIT_DP = 44;
const LINK_SLOP_DP = (LINK_HIT_DP - typography.body.lineHeight) / 2;
const LINK_SLOP = { top: LINK_SLOP_DP, bottom: LINK_SLOP_DP };
/** The checkbox's 22 box sits in a 48 touch target, 13 in from each side. */
const CHECKBOX_INSET_DP = (MIN_TOUCH_TARGET_DP - 22) / 2;
/** The consent sentence starts 12 right of the box. */
const CONSENT_GAP_DP = 12;
/** The consent sentence's line height (bodySmall). Its first line is centred on the box. */
const CONSENT_LINE_DP = 19;

/**
 * Sign in's header (S-06), placed from the screen's edges: the back box at (8, 24), and the 100x29
 * logo 32 from the top, centred across. It is 64 high, down to the back box's bottom.
 */
export function LogoHeader({ backLabel, onBack }: { backLabel: string; onBack: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.logoHeader}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        onPress={onBack}
        hitSlop={BACK_BOX_SLOP}
        style={[styles.backBox, styles.logoBack]}
      >
        <Icon name="back" size={BACK_ICON_DP} />
      </Pressable>
      <Image source={LOGO} accessibilityLabel="Shazlo" style={styles.logo} resizeMode="contain" />
    </View>
  );
}

interface HeaderProps {
  title: string;
  backLabel: string;
  onBack: () => void;
  /** A request that must be answered before leaving is on its way. */
  backDisabled?: boolean;
}

/**
 * A pushed page's header, placed from the screen's edges: the back box at (8, 18) and a one-line
 * title whose box starts at y 22. It is 58 high, down to the back box's bottom.
 */
function PushedHeader({
  title,
  backLabel,
  onBack,
  backDisabled = false,
  variant,
  titleX,
}: HeaderProps & { variant: 'title' | 'pageTitle'; titleX: number }) {
  const styles = useStyles();
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        accessibilityState={{ disabled: backDisabled }}
        disabled={backDisabled}
        onPress={onBack}
        hitSlop={BACK_BOX_SLOP}
        style={[styles.backBox, backDisabled ? styles.backDisabled : null]}
      >
        <Icon name="back" size={BACK_ICON_DP} />
      </Pressable>
      <Text
        variant={variant}
        accessibilityRole="header"
        numberOfLines={1}
        style={[styles.headerTitle, { marginLeft: titleX }]}
      >
        {title}
      </Text>
    </View>
  );
}

/** Create your account's header (S-07): the back box, then the 24/700 title at x 56. */
export function TitleHeader(props: HeaderProps) {
  return <PushedHeader {...props} variant="title" titleX={56} />;
}

/** Pages opened from Profile (About us, Help and support; S-42): the back box, then the 22/700 title at x 52. */
export function PageHeader(props: HeaderProps) {
  return <PushedHeader {...props} variant="pageTitle" titleX={52} />;
}

/**
 * A sign-up form's page: the header stays on top and the form scrolls under it, clear of the system
 * bars and above the keyboard. The children get no side padding, so each sets its own 16.
 */
export function FormPage({ header, children }: { header: ReactNode; children: ReactNode }) {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      {header}
      <KeyboardAvoidingView style={styles.root} behavior="padding">
        <ScrollView contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** An underlined link inside a sentence, in the text colour: 14/400 by default, 15/400 as `body`. */
export function InlineLink({
  label,
  onPress,
  variant = 'bodySmall',
}: {
  label: string;
  onPress: () => void;
  variant?: 'body' | 'bodySmall';
}) {
  const styles = useStyles();
  return (
    <Text variant={variant} accessibilityRole="link" onPress={onPress} style={styles.inlineLink}>
      {label}
    </Text>
  );
}

/**
 * A link on a line of its own ("Forgot password?", "Create an account" on S-06): 15/400 underlined, in
 * the text colour, as wide as its words, with a 44 touch area.
 */
export function TextLink({
  label,
  onPress,
  disabled = false,
  accessibilityHint,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityHint?: string;
  /** Placement from outside. On its own the link hugs the start of its line. */
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={LINK_SLOP}
      style={({ pressed }) => [styles.textLink, pressed || disabled ? styles.dimmed : null, style]}
    >
      <Text variant="body" style={styles.inlineLink}>
        {label}
      </Text>
    </Pressable>
  );
}

const GENDER_CHOICES: readonly { value: SignUpGender; labelKey: string }[] = [
  { value: 'WOMEN', labelKey: 'signUp.genderFemale' },
  { value: 'MEN', labelKey: 'signUp.genderMale' },
  { value: 'OTHER', labelKey: 'signUp.genderOther' },
];

export interface GenderChoiceProps {
  /** Null until the person picks one: nothing is picked at first, and none is needed. */
  value: SignUpGender | null;
  onChange: (gender: SignUpGender) => void;
  disabled?: boolean;
}

/**
 * Gender on Create your account (S-07): the label, three 46-high choices 8 apart (Female, Male, Other)
 * and the helper 8 below them. The picked one is navy with a 15/600 white label; the others are
 * outlined, 15/400.
 */
export function GenderChoice({ value, onChange, disabled = false }: GenderChoiceProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  return (
    <View>
      <Text variant="label" style={styles.genderLabel}>
        {t('signUp.gender')}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('signUp.gender')} style={styles.genderRow}>
        {GENDER_CHOICES.map(({ value: choice, labelKey }) => {
          const picked = choice === value;
          return (
            <Pressable
              key={choice}
              accessibilityRole="radio"
              accessibilityLabel={t(labelKey)}
              accessibilityState={{ checked: picked, disabled }}
              disabled={disabled}
              onPress={() => onChange(choice)}
              hitSlop={CHOICE_SLOP}
              style={[styles.genderChoice, picked ? styles.genderPicked : null]}
            >
              <Text variant={picked ? 'strong' : 'body'} color={picked ? 'textOnBrand' : 'textPrimary'}>
                {t(labelKey)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text variant="caption" color="textTertiary" style={styles.genderHelp}>
        {t('signUp.genderHelp')}
      </Text>
    </View>
  );
}

export interface AgeFieldProps {
  /** Digits only; empty until the person types. */
  value: string;
  onChange: (digits: string) => void;
  error?: string;
  editable?: boolean;
}

/** Age, required at sign-up (S-07). It keeps digits only: the number pad can still type a dot or a minus. */
export function AgeField({ value, onChange, error, editable = true }: AgeFieldProps) {
  const { t } = useTranslation();
  return (
    <TextField
      label={t('signUp.age')}
      value={value}
      onChangeText={(typed) => onChange(typed.replace(/[^0-9]/g, ''))}
      keyboardType="number-pad"
      maxLength={AGE_MAX_DIGITS}
      width={AGE_FIELD_WIDTH_DP}
      editable={editable}
      error={error}
    />
  );
}

function openLink(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * The terms box and its sentence (S-07): "I agree to the Terms of use and Privacy policy.", 14/400,
 * 12 right of the box. The two documents stay links, so they can be read before agreeing.
 */
export function ConsentRow({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  return (
    <View style={styles.consent}>
      <Checkbox checked={checked} onChange={onChange} accessibilityLabel={t('signUp.agreeLabel')} disabled={disabled} />
      <Text variant="bodySmall" color="textSecondary" style={styles.consentText}>
        {t('signUp.agreePrefix')}
        <InlineLink label={t('signUp.terms')} onPress={() => openLink(TERMS_URL)} />
        {t('signUp.and')}
        <InlineLink label={t('signUp.privacy')} onPress={() => openLink(PRIVACY_URL)} />.
      </Text>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  logoHeader: { minHeight: LOGO_BACK_TOP_DP + BACK_BOX_DP },
  logoBack: { top: LOGO_BACK_TOP_DP },
  logo: { alignSelf: 'center', marginTop: LOGO_TOP_DP, width: LOGO_WIDTH_DP, height: LOGO_HEIGHT_DP },
  header: { minHeight: BACK_BOX_TOP_DP + BACK_BOX_DP },
  backDisabled: { opacity: 0.4 },
  backBox: {
    position: 'absolute',
    top: BACK_BOX_TOP_DP,
    left: BACK_BOX_X_DP,
    width: BACK_BOX_DP,
    height: BACK_BOX_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { marginTop: HEADER_TITLE_TOP_DP, marginRight: HEADER_TITLE_RIGHT_DP },
  root: { flex: 1, backgroundColor: c.background },
  formContent: { flexGrow: 1 },
  inlineLink: { textDecorationLine: 'underline' },
  textLink: { alignSelf: 'flex-start' },
  dimmed: { opacity: 0.6 },
  genderLabel: { marginBottom: 4 },
  genderRow: { flexDirection: 'row', gap: 8 },
  genderChoice: {
    flex: 1,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.field,
    borderWidth: 1,
    borderColor: c.borderControl,
    backgroundColor: c.card,
  },
  genderPicked: { backgroundColor: c.brand, borderColor: c.brand },
  // 13/400 with a 1.35 line height, at most 350 wide.
  genderHelp: { marginTop: 8, lineHeight: 17.55, maxWidth: 350 },
  // The box's touch target reaches 13 past the box, so the row starts 13 to the left of the content.
  consent: { flexDirection: 'row', alignItems: 'flex-start', marginLeft: -CHECKBOX_INSET_DP },
  consentText: {
    flex: 1,
    // 12 from the box is 1 inside the touch target's right edge.
    marginLeft: CONSENT_GAP_DP - CHECKBOX_INSET_DP,
    paddingTop: (MIN_TOUCH_TARGET_DP - CONSENT_LINE_DP) / 2,
  },
}));
