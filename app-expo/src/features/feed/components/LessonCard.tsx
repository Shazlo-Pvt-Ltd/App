import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { fontFamily, Gradient, Icon, makeStyles, radii, Text, useWashes, type IconName } from '../../../ui';

/** The lesson's demo piece. It is the same photo as the first tile of the welcome wall. */
const PHOTO = require('../../../../assets/design/welcome/01.jpg') as number;

export const LESSON_CARD_WIDTH_DP = 240;
export const LESSON_CARD_HEIGHT_DP = 340;

export interface LessonCardProps {
  /** The stamp's glyph: the step's action (heart, x, bag or bookmark). */
  stamp: IconName;
  /** The solid version of the glyph (the heart and the bookmark). */
  stampFilled?: boolean;
  /** The word under the stamp: LIKE, PASS, BAG or CLOSET. */
  stampLabel: string;
}

/**
 * The swipe lesson's practice card (S-02 to S-05). It is not a product card: a bundled photo, a
 * fixed title, rating and price, the step's stamp and the finger that shows the drag. It is drawn at
 * the design's 240x340; the screen scales it down on short phones. Screen readers hear the card
 * around it, so nothing in it is read on its own.
 */
export function LessonCard({ stamp, stampFilled = false, stampLabel }: LessonCardProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const w = useWashes();
  return (
    <View
      style={styles.card}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="lesson-card-face"
    >
      <Image source={PHOTO} style={StyleSheet.absoluteFill} contentFit="cover" />
      <Gradient colors={w.photoShade.colors} locations={w.photoShade.locations} style={styles.shade} />
      <View style={styles.stamp} testID="lesson-stamp">
        <Icon name={stamp} filled={stampFilled} size={44} color="textOnPhoto" />
      </View>
      <Text variant="strong" color="textOnPhoto" style={styles.stampLabel}>
        {stampLabel}
      </Text>
      <View style={styles.finger} testID="lesson-finger">
        {/* The finger stays ink on its white circle in both themes. */}
        <Icon name="hand" size={28} color="inkFixed" testID="lesson-hand" />
      </View>
      <Text variant="bodySmall" color="textOnPhoto" numberOfLines={2} style={styles.title}>
        {t('lesson.demo.title')}
      </Text>
      <View style={styles.side}>
        <View style={styles.rating}>
          <Text variant="fine" color="textOnPhoto" style={styles.ratingValue}>
            {t('lesson.demo.rating')}
          </Text>
          <Icon name="star" filled size={11} color="accent" />
        </View>
        <Text variant="cardTitle" color="textOnPhoto" style={styles.price}>
          {t('lesson.demo.price')}
        </Text>
      </View>
    </View>
  );
}

const STAMP_DP = 92;
const FINGER_DP = 56;

// Exactly as in the screens, in the card's own coordinates: the shade over the last 120; the stamp
// circle at y 96 with its word at 196 and the finger at 226, all centred; the title 14 from the left
// and 9 from the bottom, 120 wide; on the right, 14 in, the rating row at 284 and the price at 302.
// In dark the photo and its overlays stay as they are; only the placeholder under the photo follows the
// theme (cardPlaceholder, decision D1).
const useStyles = makeStyles((c) => ({
  card: {
    width: LESSON_CARD_WIDTH_DP,
    height: LESSON_CARD_HEIGHT_DP,
    borderRadius: radii.xl,
    overflow: 'hidden',
    backgroundColor: c.cardPlaceholder,
    shadowColor: c.shadowInk,
    shadowOpacity: 0.16,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  shade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 120 },
  stamp: {
    position: 'absolute',
    top: 96,
    left: (LESSON_CARD_WIDTH_DP - STAMP_DP) / 2,
    width: STAMP_DP,
    height: STAMP_DP,
    borderRadius: STAMP_DP / 2,
    // The design's 3 inner stroke: an RN border is drawn inside the box too.
    borderWidth: 3,
    borderColor: c.textOnPhoto,
    backgroundColor: c.lessonStamp,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stampLabel: {
    position: 'absolute',
    top: 196,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontFamily: fontFamily.bold,
    lineHeight: 18,
    letterSpacing: 2.4,
  },
  finger: {
    position: 'absolute',
    top: 226,
    left: (LESSON_CARD_WIDTH_DP - FINGER_DP) / 2,
    width: FINGER_DP,
    height: FINGER_DP,
    borderRadius: FINGER_DP / 2,
    backgroundColor: c.lessonFinger,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: c.shadowBlack,
    shadowOpacity: 0.25,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  title: {
    position: 'absolute',
    left: 14,
    bottom: 9,
    width: 120,
    fontFamily: fontFamily.medium,
    lineHeight: 17.5,
  },
  side: { position: 'absolute', top: 284, right: 14, alignItems: 'flex-end' },
  rating: { height: 14, flexDirection: 'row', alignItems: 'center', gap: 3 },
  ratingValue: { fontFamily: fontFamily.semibold, fontSize: 11, lineHeight: 14 },
  price: { marginTop: 4, fontSize: 20, lineHeight: 24, letterSpacing: -0.5 },
}));
