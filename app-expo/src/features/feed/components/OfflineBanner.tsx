import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { colors, Text } from '../../../ui';

const ICON_DP = 18;

/** The navy notice of the design screen "DiscoverOffline". */
export function OfflineBanner() {
  const { t } = useTranslation();
  return (
    <View style={styles.banner} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Ionicons name="cloud-offline-outline" size={ICON_DP} color={colors.textOnBrand} />
      <Text variant="caption" color="textOnBrand" style={styles.text}>
        {t('deck.offline')}
      </Text>
    </View>
  );
}

// As in the screen: margin 0 16 12, padded 10 12, 8 corners, 13px text.
const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: colors.brand,
  },
  text: { flex: 1, lineHeight: 17.5 },
});
