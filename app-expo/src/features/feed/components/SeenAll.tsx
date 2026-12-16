import { Image, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text } from '../../../ui';

export interface SeenAllProps {
  onStartAgain: () => void;
  busy: boolean;
}

const BACK_PHOTO = require('../../../../assets/design/welcome/01.jpg') as number;
const FRONT_PHOTO = require('../../../../assets/design/welcome/02.jpg') as number;

/**
 * The design screen "SeenAll". Its "Change filters" link comes with the filters, after P2. The two
 * tilted photos are the design's own; the screen uses Welcome's, since its pictures are demo items.
 */
export function SeenAll({ onStartAgain, busy }: SeenAllProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.root}>
      <View style={styles.photos} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Image source={BACK_PHOTO} style={[styles.photo, styles.back]} />
        <Image source={FRONT_PHOTO} style={[styles.photo, styles.front]} />
      </View>
      <Text variant="body" accessibilityRole="header" style={styles.title}>
        {t('deck.seenAllTitle')}
      </Text>
      <Text variant="bodyLarge" color="textSecondary" style={styles.body}>
        {t('deck.seenAllBody')}
      </Text>
      <View style={styles.button}>
        <Button label={t('deck.startAgain')} size="large" onPress={onStartAgain} busy={busy} />
      </View>
    </View>
  );
}

// As in the screen: centred, padded 0 36, 12 between; the photos 120 by 150 with 14 below.
const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 36 },
  photos: { width: 120, height: 150, marginBottom: 14 },
  photo: { position: 'absolute', borderRadius: 14 },
  back: { left: 0, top: 10, width: 90, height: 124, opacity: 0.55, transform: [{ rotate: '-10deg' }] },
  front: {
    right: 0,
    top: 0,
    width: 96,
    height: 132,
    transform: [{ rotate: '7deg' }],
    shadowColor: '#111111',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 26, lineHeight: 31, letterSpacing: -0.5, textAlign: 'center' },
  body: { textAlign: 'center', lineHeight: 21.75, color: colors.textSecondary },
  button: { alignSelf: 'stretch', marginTop: 16 },
});
