import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, MIN_TOUCH_TARGET_DP, radii, Screen, spacing, Text } from '../../../ui';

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

export function HowItWorksScreen({ onDone }: HowItWorksScreenProps) {
  const { t } = useTranslation();
  return (
    <Screen scroll>
      <View style={styles.top}>
        <Pressable accessibilityRole="button" onPress={onDone} style={styles.skip}>
          <Text variant="label">{t('howItWorks.skip')}</Text>
        </Pressable>
      </View>
      <View style={styles.body}>
        <Text variant="title" accessibilityRole="header">
          {t('howItWorks.title')}
        </Text>
        {TIPS.map(({ key, icon }) => (
          <View key={key} style={styles.tip}>
            <View style={styles.badge}>
              <Ionicons name={icon} size={TIP_ICON_DP} color={colors.textPrimary} accessibilityElementsHidden />
            </View>
            <View style={styles.tipText}>
              <Text variant="label">{t(`howItWorks.tips.${key}.title`)}</Text>
              <Text variant="caption" color="textSecondary">
                {t(`howItWorks.tips.${key}.body`)}
              </Text>
            </View>
          </View>
        ))}
        <Button label={t('howItWorks.start')} onPress={onDone} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: 'flex-end' },
  skip: { minHeight: MIN_TOUCH_TARGET_DP, justifyContent: 'center', paddingHorizontal: spacing.sm },
  body: { gap: spacing.lg },
  tip: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  badge: {
    width: TIP_BADGE_DP,
    height: TIP_BADGE_DP,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipText: { flex: 1, gap: spacing.xs },
});
