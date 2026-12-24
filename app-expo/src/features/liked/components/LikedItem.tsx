import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import {
  bagActionFor,
  brandLine,
  Icon,
  makeStyles,
  photoUrls,
  priceLine,
  radii,
  Text,
  useColors,
  type CardProduct,
} from '../../../ui';

export interface LikedItemProps {
  product: CardProduct;
  /** The photo's height, from the tile's place in the grid (likedPhotoHeight). */
  photoHeight: number;
  /** Opens the piece's own card (/liked/[id]). */
  onOpen: () => void;
  onRemove: () => void;
  /** While its removal is on its way: dimmed, and the cross does nothing. */
  removing: boolean;
  onAddToCloset: () => void;
  onAddToBag: () => void;
  /** While its Add to bag is on its way: a spinner in the bag circle, which does nothing. */
  adding: boolean;
}

/**
 * The photo heights of S-20, as a share of the column's width, by the tile's index: 196, 250 and 230
 * on a 173 column. The design shows three tiles; repeating them every three is our build choice.
 * Core has no photo sizes (core-asks P3 #12), so the stagger comes from the index.
 */
const PHOTO_RATIOS = [1.133, 1.445, 1.329] as const;

export function likedPhotoHeight(columnWidth: number, index: number): number {
  return Math.round(columnWidth * (PHOTO_RATIOS[index % PHOTO_RATIOS.length] ?? PHOTO_RATIOS[0]));
}

const ICON_DP = 18;
const CIRCLE_DP = 36;
/** The 36 circles and the 36 cross keep the 48 touch target. */
const HIT_SLOP = 6;

/**
 * One liked piece in the staggered grid of S-20 (change 10): a white card with the photo, the
 * brand with the cross that takes it off the list, the title, the price and two circles, Add to
 * closet and Add to bag. The photo opens the piece's card. Sizes, MRP and % off show on the card,
 * not here.
 */
export function LikedItem({
  product,
  photoHeight,
  onOpen,
  onRemove,
  removing,
  onAddToCloset,
  onAddToBag,
  adding,
}: LikedItemProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const photo = photoUrls(product)[0];
  const price = priceLine(product, null);
  const external = bagActionFor(product, null).kind === 'external';
  return (
    <View style={[styles.card, removing ? styles.removing : null]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('liked.open', { title: product.title })}
        onPress={onOpen}
        style={[styles.photo, { height: photoHeight }]}
      >
        {photo ? (
          <Image
            source={{ uri: photo }}
            recyclingKey={product.id}
            contentFit="cover"
            cachePolicy="memory-disk"
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </Pressable>
      <View style={styles.body}>
        <Text variant="strong" style={styles.brand} numberOfLines={1}>
          {brandLine(product)}
        </Text>
        <Text variant="bodySmall" color="textTertiary" style={styles.title} numberOfLines={2}>
          {product.title}
        </Text>
        <Text variant="button" style={styles.price}>
          {formatPaise(price.pricePaise)}
        </Text>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('liked.addPieceToCloset', { title: product.title })}
            onPress={onAddToCloset}
            hitSlop={HIT_SLOP}
            style={({ pressed }) => [styles.circle, pressed ? styles.pressed : null]}
          >
            <Icon name="bookmark" size={ICON_DP} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(external ? 'liked.buyPieceOnSite' : 'liked.addPieceToBag', { title: product.title })}
            accessibilityState={{ busy: adding, disabled: adding }}
            disabled={adding}
            onPress={onAddToBag}
            hitSlop={HIT_SLOP}
            style={({ pressed }) => [styles.circle, pressed ? styles.pressed : null]}
          >
            {adding ? <ActivityIndicator size="small" color={c.textPrimary} /> : <Icon name="bag" size={ICON_DP} />}
          </Pressable>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('liked.remove', { title: product.title })}
        accessibilityState={{ busy: removing, disabled: removing }}
        disabled={removing}
        onPress={onRemove}
        hitSlop={HIT_SLOP}
        style={[styles.remove, { top: photoHeight + 2 }]}
      >
        <Icon name="x" size={ICON_DP} />
      </Pressable>
    </View>
  );
}

// As in S-20: a white card (card, so Card in dark) with 16 corners, clipped, no border or shadow.
// Under the photo, padded 12 at the sides: the brand 10 below the photo (15/600, line 18), the
// title 3 below it (14/400, line 18.9, 2 lines), the price 4 below that (16/600, line 20), then 10
// down the two 36 circles, 8 apart, and 12 at the bottom. The cross is a 36 box 2 in from the right, 2 below the photo.
const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.card, borderRadius: radii.card, overflow: 'hidden' },
  removing: { opacity: 0.5 },
  photo: { width: '100%', backgroundColor: c.cardPlaceholder },
  body: { paddingTop: 10, paddingHorizontal: 12, paddingBottom: 12 },
  // Clear of the cross: its box starts 26 inside the body's right edge.
  brand: { lineHeight: 18, marginRight: 26 },
  title: { marginTop: 3, lineHeight: 18.9 },
  price: { marginTop: 4 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  circle: {
    width: CIRCLE_DP,
    height: CIRCLE_DP,
    borderRadius: CIRCLE_DP / 2,
    borderWidth: 1,
    borderColor: c.borderButton,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  remove: {
    position: 'absolute',
    right: 2,
    width: CIRCLE_DP,
    height: CIRCLE_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
