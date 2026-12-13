import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, spacing, Text } from '../../../ui';

export interface WelcomeScreenProps {
  onStart: () => void;
  onSignIn: () => void;
}

/**
 * The first screen on a new device. The design's logo image and its background of product photos
 * are not app assets yet, so the logo is set as text on the plain dark background.
 */
export function WelcomeScreen({ onStart, onSignIn }: WelcomeScreenProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.root}>
      <View style={styles.brand}>
        <Text variant="display" color="textOnBrand" accessibilityRole="header">
          {t('welcome.logo')}
        </Text>
        <Text variant="heading" color="accent">
          {t('welcome.tagline')}
        </Text>
      </View>
      <View style={styles.actions}>
        <Button label={t('welcome.start')} variant="accent" onPress={onStart} />
        <Button label={t('welcome.haveAccount')} variant="secondary" onPress={onSignIn} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.backgroundInverse, padding: spacing.xl },
  brand: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  actions: { gap: spacing.md, paddingBottom: spacing.xxl },
});
