import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, radii, Text } from '../../../ui';

export interface HowItWorksScreenProps {
  /** Skip and Start swiping both end onboarding. */
  onDone: () => void;
}

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The seven gestures of the deck, in the design's order. */
const TIPS: readonly { key: string; icon: IconName }[] = [
  { key: 'like', icon: 'arrow-forward' },
  { key: 'pass', icon: 'arrow-back' },
  { key: 'bag', icon: 'arrow-up' },
  { key: 'save', icon: 'arrow-down' },
  { key: 'tap', icon: 'hand-left-outline' },
  { key: 'pinch', icon: 'expand-outline' },
  { key: 'info', icon: 'information-circle-outline' },
];

const TIP_ICON_DP = 22;
const TIP_BADGE_DP = 46;

/** The design screen "How Shazlo works" (Onboarding in the canvas). */
export function HowItWorksScreen({ onDone }: HowItWorksScreenProps) {
  const { t } = useTranslation();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.top}>
        <Pressable accessibilityRole="button" onPress={onDone} style={styles.skip}>
          <Text variant="bodyLarge" style={styles.skipLabel}>
            {t('howItWorks.skip')}
          </Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        <Text variant="display" accessibilityRole="header" style={styles.title}>
          {t('howItWorks.title')}
        </Text>
        {TIPS.map(({ key, icon }) => (
          <View key={key} style={styles.tip}>
            <View style={styles.badge}>
              <Ionicons name={icon} size={TIP_ICON_DP} color={colors.textPrimary} accessibilityElementsHidden />
            </View>
            <View style={styles.tipText}>
              <Text variant="strong">{t(`howItWorks.tips.${key}.title`)}</Text>
              <Text variant="caption" color="textTertiary">
                {t(`howItWorks.tips.${key}.body`)}
              </Text>
            </View>
          </View>
        ))}
        <View style={styles.grow} />
        <Button label={t('howItWorks.start')} size="large" onPress={onDone} />
      </ScrollView>
    </SafeAreaView>
  );
}

// Spacing as in the screen: Skip padded 10 12 0, the body 4 24 32 with 16 between rows.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  top: { flexDirection: 'row', justifyContent: 'flex-end', paddingTop: 10, paddingHorizontal: 12 },
  skip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  skipLabel: { fontFamily: fontFamily.medium },
  body: { flexGrow: 1, gap: 16, paddingTop: 4, paddingHorizontal: 24, paddingBottom: 32 },
  title: { marginBottom: 6 },
  tip: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  badge: {
    width: TIP_BADGE_DP,
    height: TIP_BADGE_DP,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipText: { flex: 1, gap: 2 },
  grow: { flexGrow: 1 },
});
