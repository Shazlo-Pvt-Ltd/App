import type { ReactNode } from 'react';
import { Pressable, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { formatPaise } from '../../lib/money';
import { Icon } from '../primitives/Icon';
import { makeStyles } from '../theme';
import { fontFamily, radii } from '../tokens';
import { priceLine, ratingLine, type CardProduct } from './productDisplay';

export interface ProductCardBackProps {
  product: CardProduct;
  pickedVariantId: string | null;
  onFlipBack: () => void;
  /** The sections below the header (the products feature's, passed in by a route). */
  children: ReactNode;
}

const CLOSE_ICON_DP = 24;
const STAR_ICON_DP = 14;

/**
 * The back of a product card (S-12, the card flipped): the title and the price of the size picked
 * (the same as the front's), with the MRP struck through and the % off when there is a discount (the
 * design shows the price alone; added by the user's request, 2026-12-24), the rating and the number
 * of reviews when Core has them (also by request), the button that turns it back, a line, and the
 * product's sections below.
 */
export function ProductCardBack({ product, pickedVariantId, onFlipBack, children }: ProductCardBackProps) {
  const { t } = useTranslation();
  const cardBackStyles = useCardBackStyles();
  const styles = useStyles();
  const price = priceLine(product, pickedVariantId);
  const rating = ratingLine(product);
  return (
    <View style={cardBackStyles.card}>
      <View style={[cardBackStyles.header, styles.headerLine]}>
        <NativeText style={cardBackStyles.title} accessibilityRole="header">
          {product.title}
        </NativeText>
        <View style={styles.prices}>
          <NativeText style={cardBackStyles.subtitle}>{formatPaise(price.pricePaise)}</NativeText>
          {price.mrpPaise ? (
            <>
              <NativeText
                style={[cardBackStyles.subtitle, styles.mrp]}
                accessibilityLabel={t('card.mrp', { price: formatPaise(price.mrpPaise) })}
              >
                {formatPaise(price.mrpPaise)}
              </NativeText>
              <NativeText style={[cardBackStyles.subtitle, styles.off]}>
                {t('card.percentOff', { percent: price.discountPercent })}
              </NativeText>
            </>
          ) : null}
        </View>
        {rating ? (
          <View
            style={styles.rating}
            accessible
            accessibilityLabel={t('card.rating', { average: rating.average, count: rating.count })}
          >
            <NativeText style={styles.average}>{rating.average}</NativeText>
            <Icon name="star" filled size={STAR_ICON_DP} color="accent" />
            <NativeText style={styles.reviews}>|</NativeText>
            <NativeText style={styles.reviews}>
              {t('card.reviews', { count: rating.count, formatted: rating.compactCount })}
            </NativeText>
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('card.flipBack')}
          onPress={onFlipBack}
          hitSlop={CLOSE_HIT_SLOP}
          style={cardBackStyles.close}
        >
          <Icon name="x" size={CLOSE_ICON_DP} />
        </Pressable>
      </View>
      <View style={styles.body}>{children}</View>
    </View>
  );
}

/** The close box is 40 in the design; this makes its target 44. */
export const CLOSE_HIT_SLOP = 2;

/**
 * The card and header both backs share (S-12, S-13), exactly as in the screens: a white card with 22
 * corners, filling the card as the front does (the design stops them at 600, which let the next card show
 * underneath on a taller phone; changed by the user's request, 2026-12-24); the title 18/600 at (20, 24), the subtitle 15/400 at (20, 52), the close
 * box 40 at (306, 22). The details back draws a 1dp line at 84; the size guide does not.
 * Dark (S-12): the card #1A1512, the title paper, the subtitle #D9CFC2; the shadow stays ink.
 */
export const useCardBackStyles = makeStyles((c) => ({
  card: {
    flex: 1,
    borderRadius: radii.xl,
    overflow: 'hidden',
    backgroundColor: c.cardBack,
    shadowColor: c.shadowInk,
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  header: { paddingTop: 24, paddingLeft: 20, paddingRight: 60, paddingBottom: 14 },
  title: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 18, lineHeight: 22 },
  subtitle: {
    marginTop: 6,
    color: c.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 18,
  },
  close: {
    position: 'absolute',
    top: 22,
    right: 12,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));

const useStyles = makeStyles((c) => ({
  headerLine: { borderBottomWidth: 1, borderBottomColor: c.border },
  body: { flex: 1, minHeight: 0 },
  prices: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 },
  mrp: { color: c.textTertiary, textDecorationLine: 'line-through' },
  off: { color: c.discountText, fontFamily: fontFamily.bold },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  average: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16 },
  reviews: { color: c.textTertiary, fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 16 },
}));
