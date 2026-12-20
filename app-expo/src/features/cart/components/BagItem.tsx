import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { brandLine, colors, fontFamily, photoUrls } from '../../../ui';
import type { BagLine } from '../api/bag';

/** The design's stepper stops at 5; Core allows up to 20 a line (decided 2026-12-16). */
export const BAG_QUANTITY_MAX = 5;

export interface BagItemProps {
  line: BagLine;
  /** What the stepper shows: the quantity on its way to Core, or Core's. */
  quantity: number;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
  /** Opens the piece's own card. */
  onOpen: () => void;
  /** Move to closet (P4b): saves the piece to a closet, then takes it out of the bag. */
  onMove?: () => void;
}

const REMOVE_ICON_DP = 20;

/**
 * One line of the bag (design screens "Bag" and "BagStock"): photo, brand, name, the line's price
 * with MRP and % off, the quantity stepper, the size, and the cross that removes it. A size sold
 * out since it went into the bag is greyed and marked, with "Not included" in place of the
 * stepper.
 *
 * Move to closet under the size (P4b). Left out on purpose: changing the size in the bag (decided
 * 2026-12-16: read-only) and Size guide (its screen comes later).
 */
export function BagItem({ line, quantity, onQuantity, onRemove, onOpen, onMove }: BagItemProps) {
  const { t } = useTranslation();
  const { product, variant } = line;
  const photo = photoUrls(product)[0];
  const soldOut = variant.inStock === false;
  // Whole paise from Core's unit price; the bag's subtotal is Core's own figure.
  const linePaise = variant.pricePaise * quantity;
  const mrpPaise = variant.mrpPaise > variant.pricePaise ? variant.mrpPaise * quantity : null;
  const percentOff = mrpPaise ? Math.round(((variant.mrpPaise - variant.pricePaise) / variant.mrpPaise) * 100) : null;

  return (
    <View
      style={[styles.card, soldOut ? styles.cardSoldOut : null]}
      accessibilityLabel={
        soldOut ? t('bag.soldOutLine', { title: product.title, size: variant.size ?? '' }) : undefined
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('bag.open', { title: product.title })}
        onPress={onOpen}
        style={styles.thumb}
      >
        {photo ? (
          <Image
            source={{ uri: photo }}
            recyclingKey={line.id}
            contentFit="cover"
            cachePolicy="memory-disk"
            style={[StyleSheet.absoluteFill, soldOut ? styles.thumbSoldOut : null]}
          />
        ) : null}
        {soldOut ? (
          <View style={styles.badge}>
            <NativeText style={styles.badgeText}>{t('bag.soldOutBadge')}</NativeText>
          </View>
        ) : null}
      </Pressable>

      <View style={styles.info}>
        <NativeText style={styles.brand} numberOfLines={1}>
          {brandLine(product)}
        </NativeText>
        <NativeText style={styles.name} numberOfLines={1}>
          {product.title}
        </NativeText>

        <View style={styles.priceRow}>
          {soldOut ? (
            <NativeText style={[styles.lineTotal, styles.lineTotalSoldOut]}>
              {formatPaise(variant.pricePaise)}
            </NativeText>
          ) : (
            <View style={styles.prices}>
              <NativeText style={styles.lineTotal}>{formatPaise(linePaise)}</NativeText>
              {mrpPaise ? (
                <View style={styles.mrpRow}>
                  <NativeText style={styles.mrp} accessibilityLabel={t('card.mrp', { price: formatPaise(mrpPaise) })}>
                    {formatPaise(mrpPaise)}
                  </NativeText>
                  <NativeText style={styles.off}>{t('card.percentOff', { percent: percentOff })}</NativeText>
                </View>
              ) : null}
              {quantity > 1 ? (
                <NativeText style={styles.each}>{t('bag.each', { price: formatPaise(variant.pricePaise) })}</NativeText>
              ) : null}
            </View>
          )}
          {soldOut ? (
            <View style={styles.notIncluded}>
              <NativeText style={styles.notIncludedText}>{t('bag.notIncluded')}</NativeText>
            </View>
          ) : (
            <View
              style={styles.stepper}
              accessibilityRole="none"
              accessibilityLabel={t('bag.quantityOf', { title: product.title })}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('bag.oneLess')}
                accessibilityState={{ disabled: quantity <= 1 }}
                disabled={quantity <= 1}
                onPress={() => onQuantity(quantity - 1)}
                style={[styles.step, quantity <= 1 ? styles.stepOff : null]}
              >
                <NativeText style={styles.stepText}>−</NativeText>
              </Pressable>
              <NativeText style={styles.quantity}>{quantity}</NativeText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('bag.oneMore')}
                accessibilityState={{ disabled: quantity >= BAG_QUANTITY_MAX }}
                disabled={quantity >= BAG_QUANTITY_MAX}
                onPress={() => onQuantity(quantity + 1)}
                style={[styles.step, quantity >= BAG_QUANTITY_MAX ? styles.stepOff : null]}
              >
                <NativeText style={styles.stepText}>+</NativeText>
              </Pressable>
            </View>
          )}
        </View>

        {variant.size ? (
          soldOut ? (
            <NativeText style={styles.soldOutMessage}>{t('bag.sizeSoldOut', { size: variant.size })}</NativeText>
          ) : (
            <NativeText style={styles.size}>{t('bag.size', { size: variant.size })}</NativeText>
          )
        ) : soldOut ? (
          <NativeText style={styles.soldOutMessage}>{t('bag.pieceSoldOut')}</NativeText>
        ) : null}

        {onMove ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('bag.moveLabel', { title: product.title })}
            onPress={onMove}
            style={({ pressed }) => [styles.move, pressed ? styles.movePressed : null]}
          >
            <Ionicons name="bookmark-outline" size={15} color={colors.brand} />
            <NativeText style={styles.moveText}>{t('bag.move')}</NativeText>
          </Pressable>
        ) : null}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('bag.remove', { title: product.title })}
        onPress={onRemove}
        style={styles.remove}
      >
        <Ionicons name="close" size={REMOVE_ICON_DP} color={colors.textPrimary} />
      </Pressable>
    </View>
  );
}

// Exactly as in the screens: a white card with 18 corners, padded 10, 14 between photo and text;
// the photo 96 x 143 with 14 corners; brand 15/600, name 14, line price 16/600, MRP and % off 12;
// the stepper's buttons 30 square inside a 1dp border with 10 corners; the cross 44 square at 4, 4.
const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: 14,
    padding: 10,
    borderRadius: 18,
    backgroundColor: colors.background,
  },
  cardSoldOut: { borderWidth: 1.5, borderColor: colors.soldOut, padding: 8.5 },
  thumb: { width: 96, height: 143, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.cardPlaceholder },
  thumbSoldOut: { opacity: 0.55 },
  badge: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: colors.soldOut,
    alignItems: 'center',
  },
  badgeText: { color: colors.textOnBrand, fontFamily: fontFamily.bold, fontSize: 11, letterSpacing: 0.8 },
  info: { flex: 1, minWidth: 0, gap: 2, paddingTop: 2 },
  brand: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15, paddingRight: 36 },
  name: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 14, paddingRight: 36 },
  priceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginTop: 4 },
  prices: { flexShrink: 1 },
  lineTotal: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16 },
  lineTotalSoldOut: { color: colors.textDisabled, textDecorationLine: 'line-through' },
  mrpRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  mrp: {
    color: colors.placeholder,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 15.6,
    textDecorationLine: 'line-through',
  },
  off: { color: colors.discountText, fontFamily: fontFamily.bold, fontSize: 12, lineHeight: 15.6 },
  each: { color: colors.placeholder, fontFamily: fontFamily.regular, fontSize: 12 },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderButton,
    borderRadius: 10,
  },
  step: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  stepOff: { opacity: 0.3 },
  stepText: { color: colors.textPrimary, fontFamily: fontFamily.regular, fontSize: 18 },
  quantity: { minWidth: 22, textAlign: 'center', color: colors.textPrimary, fontFamily: fontFamily.bold, fontSize: 14 },
  notIncluded: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, backgroundColor: colors.soldOutSoft },
  notIncludedText: { color: colors.soldOutText, fontFamily: fontFamily.bold, fontSize: 12 },
  size: { marginTop: 2, color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 13 },
  soldOutMessage: { marginTop: 2, color: colors.soldOutText, fontFamily: fontFamily.semibold, fontSize: 13 },
  // Move to closet, as in the screen: a pale navy pill, 34 high, padded 0 12 0 9, 13/500.
  move: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    marginTop: 'auto',
    paddingLeft: 9,
    paddingRight: 12,
    borderRadius: 999,
    backgroundColor: colors.closetPill,
  },
  movePressed: { opacity: 0.85 },
  moveText: { color: colors.brand, fontFamily: fontFamily.medium, fontSize: 13 },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
