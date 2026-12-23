import { Image, Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, MIN_TOUCH_TARGET_DP, radii, Text } from '../../../ui';

export interface SeenAllProps {
  onStartAgain: () => void;
  busy: boolean;
  /** Opens Filters (S-16). */
  onChangeFilters: () => void;
}

const BACK_PHOTO = require('../../../../assets/design/welcome/02.jpg') as number;
const FRONT_PHOTO = require('../../../../assets/design/welcome/01.jpg') as number;
/** The design puts Change filters' text 27 under the button. */
const LINK_GAP_DP = 27;
const LINK_LINE_DP = 18;

/**
 * You have seen it all (S-18), centred between the filters row and the tab bar. It also shows when
 * the filters match nothing: the design has one copy for both (decision D9), and Change filters is
 * right there. The design's photo is a demo item, so the two photos are Welcome's.
 */
export function SeenAll({ onStartAgain, busy, onChangeFilters }: SeenAllProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.root}>
      <View style={styles.photos} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Image source={BACK_PHOTO} style={[styles.photo, styles.back]} />
        <Image source={FRONT_PHOTO} style={[styles.photo, styles.front]} />
      </View>
      <Text variant="headlineSmall" accessibilityRole="header" style={styles.title}>
        {t('deck.seenAllTitle')}
      </Text>
      <Text variant="body" color="textSecondary" style={styles.body}>
        {t('deck.seenAllBody')}
      </Text>
      <Button label={t('deck.startAgain')} onPress={onStartAgain} busy={busy} style={styles.button} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('deck.changeFilters')}
        onPress={onChangeFilters}
        style={({ pressed }) => [styles.link, pressed && styles.pressed]}
        testID="change-filters"
      >
        <Text variant="bodyMedium" style={styles.linkText}>
          {t('deck.changeFilters')}
        </Text>
      </Pressable>
    </View>
  );
}

// As in the design: the photos in a 132x140 group, upright with no shadow (the back one 80x110 at
// (0,26) at 60%, the front 108x140 at (24,0), both with 12 corners); 42 below them the title 26/700
// with line height 32; 10 below it the body, 310 wide with line height 21.75; 25 below that the
// button, 318 wide; 27 below the button the underlined Change filters, 15/500. Its text sits in the
// middle of a 48 touch area, so the area starts 15 nearer the button.
const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  photos: { width: 132, height: 140, marginBottom: 42 },
  photo: { position: 'absolute', borderRadius: radii.md },
  back: { left: 0, top: 26, width: 80, height: 110, opacity: 0.6 },
  front: { left: 24, top: 0, width: 108, height: 140 },
  title: { lineHeight: 32, textAlign: 'center' },
  body: { width: 310, maxWidth: '100%', marginTop: 10, lineHeight: 21.75, textAlign: 'center' },
  button: { width: 318, maxWidth: '100%', marginTop: 25 },
  link: {
    minHeight: MIN_TOUCH_TARGET_DP,
    marginTop: LINK_GAP_DP - (MIN_TOUCH_TARGET_DP - LINK_LINE_DP) / 2,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkText: { textAlign: 'center', textDecorationLine: 'underline' },
  pressed: { opacity: 0.6 },
});
