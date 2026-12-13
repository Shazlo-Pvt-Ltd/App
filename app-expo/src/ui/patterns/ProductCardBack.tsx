import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { formatPaise } from '../../lib/money';
import { colors, fontFamily } from '../tokens';
import { brandLine, priceLine, type CardProduct } from './productDisplay';

export interface ProductCardBackProps {
  product: CardProduct;
  pickedVariantId: string | null;
  onFlipBack: () => void;
  /** The sections below the header (the products feature's, passed in by a route). */
  children: ReactNode;
}

const CLOSE_ICON_DP = 24;

/**
 * The back of a product card (design screen "Product"): brand, title and the same price as the
 * front, the button that turns it back, and the product's sections below.
 */
export function ProductCardBack({ product, pickedVariantId, onFlipBack, children }: ProductCardBackProps) {
  const { t } = useTranslation();
  const price = priceLine(product, pickedVariantId);
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.names}>
          <NativeText style={styles.brand} numberOfLines={1}>
            {brandLine(product)}
          </NativeText>
          <NativeText style={styles.title} accessibilityRole="header">
            {product.title}
          </NativeText>
          <View style={styles.prices}>
            <NativeText style={styles.price}>{formatPaise(price.pricePaise)}</NativeText>
            {price.mrpPaise ? (
              <>
                <NativeText
                  style={styles.mrp}
                  accessibilityLabel={t('card.mrp', { price: formatPaise(price.mrpPaise) })}
                >
                  {formatPaise(price.mrpPaise)}
                </NativeText>
                <NativeText style={styles.off}>{t('card.percentOff', { percent: price.discountPercent })}</NativeText>
              </>
            ) : null}
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('card.flipBack')}
          onPress={onFlipBack}
          style={styles.close}
        >
          <Ionicons name="close" size={CLOSE_ICON_DP} color={colors.textPrimary} />
        </Pressable>
      </View>
      <View style={styles.body}>{children}</View>
    </View>
  );
}

// Exactly as in the screen: 22 corners on #F4F4F6; the header padded 18 10 12 20 over a 1dp line;
// brand 12/700 uppercase, title 18/600, price 15/700, MRP 13 struck, % off 13/700.
const styles = StyleSheet.create({
  card: {
    flex: 1,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: colors.cardBack,
    shadowColor: '#111111',
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingTop: 18,
    paddingRight: 10,
    paddingBottom: 12,
    paddingLeft: 20,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  names: { flex: 1, gap: 4, paddingTop: 4 },
  brand: {
    color: colors.textTertiary,
    fontFamily: fontFamily.bold,
    fontSize: 12,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  title: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 18, letterSpacing: -0.2 },
  prices: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  price: { color: colors.textPrimary, fontFamily: fontFamily.bold, fontSize: 15 },
  mrp: { color: colors.placeholder, fontFamily: fontFamily.regular, fontSize: 13, textDecorationLine: 'line-through' },
  off: { color: colors.discountText, fontFamily: fontFamily.bold, fontSize: 13 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minHeight: 0 },
});
