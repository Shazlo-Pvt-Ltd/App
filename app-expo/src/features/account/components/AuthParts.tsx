import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { colors, MIN_TOUCH_TARGET_DP, Text, type TypographyVariant } from '../../../ui';

/** The design's header logo (the wordmark, 28dp high on Sign in). */
const LOGO = require('../../../../assets/design/logo.png') as number;
const LOGO_ASPECT = 308 / 89; // the image's own width and height
const LOGO_HEIGHT_DP = 28;
const BACK_ICON_DP = 24;

function BackButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.back}>
      <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
    </Pressable>
  );
}

/** Sign in's top row: back on the left, the Shazlo logo in the middle. */
export function LogoHeader({ backLabel, onBack }: { backLabel: string; onBack: () => void }) {
  return (
    <View style={styles.logoRow}>
      <BackButton label={backLabel} onPress={onBack} />
      <Image
        source={LOGO}
        accessibilityLabel="Shazlo"
        style={{ height: LOGO_HEIGHT_DP, width: LOGO_HEIGHT_DP * LOGO_ASPECT }}
        resizeMode="contain"
      />
      <View style={styles.logoSpacer} />
    </View>
  );
}

/** Create your account's top row: back, then the screen title. */
export function TitleHeader({ title, backLabel, onBack }: { title: string; backLabel: string; onBack: () => void }) {
  return (
    <View style={styles.titleRow}>
      <BackButton label={backLabel} onPress={onBack} />
      <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>
        {title}
      </Text>
    </View>
  );
}

/** Pages opened from Profile (About us, Help and support): a 44dp back arrow and a 22/700 title. */
export function PageHeader({ title, backLabel, onBack }: { title: string; backLabel: string; onBack: () => void }) {
  return (
    <View style={styles.pageRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack} style={styles.pageBack}>
        <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
      </Pressable>
      <Text variant="pageTitle" accessibilityRole="header" numberOfLines={1} style={styles.title}>
        {title}
      </Text>
    </View>
  );
}

/** A centred label between two hairlines: "or with email", "or". */
export function Divider({ label, variant = 'fine' }: { label: string; variant?: TypographyVariant }) {
  return (
    <View style={styles.divider}>
      <View style={styles.line} />
      <Text variant={variant} color="textTertiary">
        {label}
      </Text>
      <View style={styles.line} />
    </View>
  );
}

/** An underlined link inside a sentence, in the text colour. */
export function InlineLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Text variant="body" accessibilityRole="link" onPress={onPress} style={styles.inlineLink}>
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  back: {
    width: MIN_TOUCH_TARGET_DP,
    height: MIN_TOUCH_TARGET_DP,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -12,
  },
  logoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  logoSpacer: { width: 36 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12 },
  title: { flex: 1 },
  pageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 60,
    paddingTop: 8,
    paddingRight: 12,
    paddingLeft: 4,
  },
  pageBack: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
  inlineLink: { textDecorationLine: 'underline' },
});
