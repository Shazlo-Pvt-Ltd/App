import { useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FlipInEasyY } from 'react-native-reanimated';

import { ProductCardBack } from './ProductCardBack';
import { ProductCardFront } from './ProductCardFront';
import type { CardProduct } from './productDisplay';

export interface FlippableProductCardProps {
  product: CardProduct;
  pickedVariantId: string | null;
  onPickSize: (variantId: string | null) => void;
  /** Which side shows; the caller keeps it (Discover pauses swiping while the back shows). */
  flipped: boolean;
  onFlip: (toBack: boolean) => void;
  /** The sections on the back (the products feature's, passed in by a route). */
  details: ReactNode;
  /** The front's "swipe up to add to bag" hint; on unless turned off. */
  sizeHint?: boolean;
}

const FLIP_MS = 250;

/**
 * A product card the details button turns over (design screen "Product", the card flipped).
 * Each side turns in once the card has been flipped; a card that just appeared does not.
 */
export function FlippableProductCard({
  product,
  pickedVariantId,
  onPickSize,
  flipped,
  onFlip,
  details,
  sizeHint,
}: FlippableProductCardProps) {
  const [turned, setTurned] = useState(false);

  function flip(toBack: boolean): void {
    setTurned(true);
    onFlip(toBack);
  }

  return (
    <Animated.View
      key={flipped ? 'back' : 'front'}
      entering={turned ? FlipInEasyY.duration(FLIP_MS) : undefined}
      style={styles.face}
    >
      {flipped ? (
        <ProductCardBack product={product} pickedVariantId={pickedVariantId} onFlipBack={() => flip(false)}>
          {details}
        </ProductCardBack>
      ) : (
        <ProductCardFront
          product={product}
          pickedVariantId={pickedVariantId}
          onPickSize={onPickSize}
          onDetails={() => flip(true)}
          interactive
          sizeHint={sizeHint}
        />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  face: { flex: 1 },
});
