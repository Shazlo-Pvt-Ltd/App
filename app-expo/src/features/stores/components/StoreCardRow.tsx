import { Image } from 'expo-image';
import { Pressable, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { fontFamily, Icon, makeStyles, radii, Text } from '../../../ui';
import type { StoreCardData } from '../api/stores';
import { gendersLine } from '../domain/storeLine';

export interface StoreCardRowProps {
  card: StoreCardData;
  onPress: () => void;
  testID?: string;
}

const PHOTO_COUNT = 2;
const CHEVRON_DP = 20;

/**
 * One store on Stores (S-38): its first two photos, its name in capitals with the collections it has
 * under it, and a chevron. The whole card is one button that opens the store's deck. Core's logo and
 * city are not drawn: the design shows the photos, the name and the collections only.
 */
export function StoreCardRow({ card, onPress, testID }: StoreCardRowProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const words = gendersLine(card.genders).map((word) => t(`stores.${word}`));
  // The name as Core gives it, so a screen reader says the word instead of spelling the capitals;
  // the collections with a comma, which every screen reader pauses on.
  const label = words.length > 0 ? t('stores.card', { name: card.name, genders: words.join(', ') }) : card.name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t('stores.openHint')}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
    >
      <View style={styles.photos}>
        {Array.from({ length: PHOTO_COUNT }, (_, index) => {
          const uri = card.previewImages[index];
          const photoID = testID ? `${testID}-photo-${index}` : undefined;
          return uri ? (
            <Image
              key={index}
              source={{ uri }}
              contentFit="cover"
              style={styles.photo}
              accessibilityIgnoresInvertColors
              testID={photoID}
            />
          ) : (
            <View key={index} style={styles.photo} testID={photoID ? `${photoID}-none` : undefined} />
          );
        })}
      </View>
      <View style={styles.text}>
        <Text variant="cardTitle" numberOfLines={2} style={styles.name}>
          {card.name.toLocaleUpperCase('en-IN')}
        </Text>
        {words.length > 0 ? (
          <Text variant="bodySmall" color="textTertiary" numberOfLines={1} style={styles.genders}>
            {words.join(' · ')}
          </Text>
        ) : null}
      </View>
      <Icon name="chevR" size={CHEVRON_DP} />
    </Pressable>
  );
}

// As in S-38: a white card 104 high with 16 corners and no line or shadow. Two photos 58 by 80 with 8
// corners, 12 in from the left and the top, 4 apart. The text from 146, 14 after the photos: the name
// 18/700 (line 1.15) on up to two lines, the collections 4 below it in 14/400 grey. The chevron 14
// after the text and 16 from the right, so on a 390 screen the text is the design's 170 wide. The
// height is a minimum, so a larger font can grow the card instead of cutting the name.
const useStyles = makeStyles((c) => ({
  card: {
    minHeight: 104,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 16,
    borderRadius: radii.card,
    backgroundColor: c.card,
  },
  pressed: { opacity: 0.85 },
  photos: { flexDirection: 'row', gap: 4 },
  photo: { width: 58, height: 80, borderRadius: radii.size, backgroundColor: c.cardPlaceholder },
  text: { flex: 1, minWidth: 0, marginHorizontal: 14 },
  name: { fontFamily: fontFamily.bold, lineHeight: 20.7 },
  genders: { marginTop: 4 },
}));
