import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { colors, DIAGONAL, Gradient, radii, Text } from '../../../ui';

export type Collection = 'woman' | 'man';

export interface DiscoverHeaderProps {
  /** A customer sees the profile icon; a guest sees JOIN NOW in its place (GuestDiscover). */
  isCustomer: boolean;
  collection: Collection;
  onCollection: (collection: Collection) => void;
  onProfile: () => void;
  onJoin: () => void;
}

const LOGO = require('../../../../assets/design/logo.png') as number;
const LOGO_HEIGHT_DP = 30;
const LOGO_ASPECT = 308 / 89; // the image's own width and height
const PROFILE_ICON_DP = 28;

/**
 * The Discover header of the design screens: the logo, the WOMAN / MAN switch, and on the right the
 * profile icon (customers) or JOIN NOW (guests). The design's coins counter is left out on purpose.
 */
export function DiscoverHeader({ isCustomer, collection, onCollection, onProfile, onJoin }: DiscoverHeaderProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.header}>
      <View style={styles.left}>
        <Image
          source={LOGO}
          accessibilityLabel="Shazlo"
          style={{ height: LOGO_HEIGHT_DP, width: LOGO_HEIGHT_DP * LOGO_ASPECT }}
          resizeMode="contain"
        />
        <View accessibilityRole="tablist" accessibilityLabel={t('discover.collection')} style={styles.switch}>
          {(['woman', 'man'] as const).map((option) => {
            const selected = collection === option;
            return (
              <Pressable
                key={option}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => onCollection(option)}
                style={styles.option}
              >
                <Text
                  variant="overline"
                  color="textOnBrand"
                  style={[styles.optionLabel, selected ? styles.selected : styles.unselected]}
                >
                  {t(`discover.${option}`)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {isCustomer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('discover.profile')}
          onPress={onProfile}
          style={styles.profile}
        >
          <Ionicons name="person-outline" size={PROFILE_ICON_DP} color={colors.textPrimary} />
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('joinGate.join')}
          onPress={onJoin}
          style={styles.joinShadow}
        >
          <Gradient colors={[colors.goldStart, colors.goldEnd]} {...DIAGONAL} style={styles.join}>
            <Text variant="ctaSmall" color="brand">
              {t('joinGate.join')}
            </Text>
          </Gradient>
        </Pressable>
      )}
    </View>
  );
}

// Sizes as in the screen: 60 high, padded 10 12 0 16; the switch 12 apart with a 2dp amber underline.
const styles = StyleSheet.create({
  header: {
    height: 60,
    paddingTop: 10,
    paddingRight: 12,
    paddingLeft: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  left: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switch: { flexDirection: 'row', gap: 12 },
  option: { minHeight: 44, justifyContent: 'center' },
  optionLabel: { paddingBottom: 3, borderBottomWidth: 2 },
  selected: { borderBottomColor: colors.accent },
  unselected: { borderBottomColor: 'transparent', opacity: 0.62 },
  profile: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  join: { height: 36, paddingHorizontal: 16, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  // 0 2px 10px rgba(17, 17, 17, 0.18)
  joinShadow: {
    borderRadius: radii.pill,
    shadowColor: colors.textPrimary,
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
});
