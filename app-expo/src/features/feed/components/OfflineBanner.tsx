import { View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Icon, makeStyles, radii, Text } from '../../../ui';

const ICON_DP = 17;

/** The offline notice over the deck (S-19): swipes keep working and are sent once the phone is back. */
export function OfflineBanner() {
  const { t } = useTranslation();
  const styles = useStyles();
  return (
    <View style={styles.banner} accessibilityRole="alert" accessibilityLiveRegion="polite" testID="offline-banner">
      <Icon name="wifiOff" size={ICON_DP} color="textOnWash" />
      <Text variant="bodySmall" color="textOnWash" style={styles.text}>
        {t('deck.offline')}
      </Text>
    </View>
  );
}

// As in the design: 358 wide on a 390 screen (16 in from each side), at least 54 high, 10 corners,
// padded 8 top and bottom and 14 on the left, 11 from the icon to the text, which wraps to two lines.
// It has no border in either theme (S-19 dark: #241D19 with no stroke; the coins pill keeps the dark
// border). The banner sits 12 under the top bar.
const useStyles = makeStyles((c) => ({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginTop: 12,
    marginHorizontal: 16,
    minHeight: 54,
    paddingVertical: 8,
    paddingLeft: 14,
    paddingRight: 16,
    borderRadius: radii.field,
    borderWidth: 0,
    backgroundColor: c.banner,
  },
  text: { flex: 1, lineHeight: 18.9 },
}));
