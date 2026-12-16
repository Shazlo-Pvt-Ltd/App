import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { brandLine, colors, fontFamily, photoUrls, priceLine, sizeOptions, type CardProduct } from '../../../ui';

export interface LikedItemProps {
  product: CardProduct;
  /** Opens the piece's own card, where a size is picked and it can go into the bag. */
  onOpen: () => void;
  onRemove: () => void;
  /** While its removal is on its way: dimmed, and the cross does nothing. */
  removing: boolean;
}

const REMOVE_ICON_DP = 15;
const BAG_ICON_DP = 19;

/**
 * One liked piece in the grid of the design screen "Liked": photo, the cross that takes it off
 * the list, brand, title, its sizes (sold out struck through) and price.
 *
 * The photo and the bag button open the piece's own card: adding to the bag needs a size, which
 * is picked there. Left out for now: the design's closet button (closets come later).
 */
export function LikedItem({ product, onOpen, onRemove, removing }: LikedItemProps) {
  const { t } = useTranslation();
  const photo = photoUrls(product)[0];
  const price = priceLine(product, null);
  return (
    <View style={[styles.item, removing ? styles.removing : null]}>
      <View style={styles.photo}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('liked.open', { title: product.title })}
          onPress={onOpen}
          style={StyleSheet.absoluteFill}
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('liked.remove', { title: product.title })}
          accessibilityState={{ busy: removing }}
          disabled={removing}
          onPress={onRemove}
          style={styles.remove}
        >
          <Ionicons name="close" size={REMOVE_ICON_DP} color={colors.textPrimary} />
        </Pressable>
      </View>
      <NativeText style={styles.brand} numberOfLines={1}>
        {brandLine(product)}
      </NativeText>
      <NativeText style={styles.title} numberOfLines={1}>
        {product.title}
      </NativeText>
      <View style={styles.sizes} accessibilityLabel={t('liked.sizes')}>
        {sizeOptions(product).map((size) => (
          <View
            key={size.variantId}
            style={[styles.size, size.soldOut ? styles.sizeSoldOut : null]}
            accessibilityLabel={size.soldOut ? t('card.sizeSoldOut', { size: size.label }) : size.label}
          >
            <NativeText style={[styles.sizeText, size.soldOut ? styles.sizeTextSoldOut : null]}>
              {size.label}
            </NativeText>
          </View>
        ))}
      </View>
      <View style={styles.bottom}>
        <View style={styles.prices}>
          <NativeText style={styles.price}>{formatPaise(price.pricePaise)}</NativeText>
          {price.mrpPaise ? (
            <View style={styles.mrpRow}>
              <NativeText style={styles.mrp} accessibilityLabel={t('card.mrp', { price: formatPaise(price.mrpPaise) })}>
                {formatPaise(price.mrpPaise)}
              </NativeText>
              <NativeText style={styles.off}>{t('card.percentOff', { percent: price.discountPercent })}</NativeText>
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('liked.openToBuy', { title: product.title })}
          onPress={onOpen}
          style={styles.bag}
        >
          <Ionicons name="bag-outline" size={BAG_ICON_DP} color={colors.textPrimary} />
        </Pressable>
      </View>
    </View>
  );
}

// Exactly as in the screen: photo 4:5 with 14 corners; the cross 30 round, 6 from the corner;
// brand 11/600, title 14/600, size chips 22 high with 6 corners, price 14/600, MRP and % off 11.
const styles = StyleSheet.create({
  item: { flex: 1, minWidth: 0, gap: 4 },
  removing: { opacity: 0.5 },
  photo: { aspectRatio: 4 / 5, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.cardPlaceholder },
  remove: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 30,
    height: 30,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: {
    marginTop: 4,
    color: colors.textTertiary,
    fontFamily: fontFamily.semibold,
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  title: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  sizes: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 2 },
  size: {
    minWidth: 26,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.borderButton,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sizeSoldOut: { borderColor: colors.sizeSoldOutBorder },
  sizeText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 11 },
  sizeTextSoldOut: { color: colors.textDisabled, fontFamily: fontFamily.regular, textDecorationLine: 'line-through' },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  prices: { gap: 1 },
  bag: { width: 32, height: 32, marginRight: -6, alignItems: 'center', justifyContent: 'center' },
  price: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  mrpRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  mrp: { color: colors.placeholder, fontFamily: fontFamily.regular, fontSize: 11, textDecorationLine: 'line-through' },
  off: { color: colors.discountText, fontFamily: fontFamily.bold, fontSize: 11 },
});
