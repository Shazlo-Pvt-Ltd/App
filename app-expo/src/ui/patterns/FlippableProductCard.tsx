import { useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FlipInEasyY, type SharedValue } from 'react-native-reanimated';

import { ProductCardBack } from './ProductCardBack';
import { ProductCardFront, type CardPhotoLayout } from './ProductCardFront';
import type { CardFace, CardProduct } from './productDisplay';
import { SizeGuideFace } from './SizeGuideFace';

export interface FlippableProductCardProps {
  product: CardProduct;
  pickedVariantId: string | null;
  onPickSize: (variantId: string | null) => void;
  /** Which face shows; the caller keeps it (Discover pauses swiping while a back shows). */
  face: CardFace;
  /** Called with the face to turn to. */
  onFace: (face: CardFace) => void;
  /** The sections on the details back (the products feature's, passed in by a route). */
  details: ReactNode;
  /** The front's "swipe up to add to bag" hint; on unless turned off. */
  sizeHint?: boolean;
  /** The front's photo layout; `short` for the closet piece and the bag piece. */
  photoLayout?: CardPhotoLayout;
  /** The front photo's pinch scale (ProductCardFront's photoZoom); the backs never zoom. */
  photoZoom?: SharedValue<number>;
}

const FLIP_MS = 250;

/**
 * A product card with three faces: the front, the details its (i) turns to (S-12) and the size guide
 * its Size guide link turns to (S-13). Close on either back turns it to the front. Each face turns in
 * once the card has been turned; a card that just appeared does not.
 */
export function FlippableProductCard({
  product,
  pickedVariantId,
  onPickSize,
  face,
  onFace,
  details,
  sizeHint,
  photoLayout,
  photoZoom,
}: FlippableProductCardProps) {
  const [turned, setTurned] = useState(false);
  // A size guide needs a chart; without one the front stays.
  const shown: CardFace = face === 'sizeGuide' && !product.sizeChart ? 'front' : face;

  function turn(to: CardFace): void {
    setTurned(true);
    onFace(to);
  }

  return (
    <Animated.View key={shown} entering={turned ? FlipInEasyY.duration(FLIP_MS) : undefined} style={styles.face}>
      {shown === 'details' ? (
        <ProductCardBack product={product} pickedVariantId={pickedVariantId} onFlipBack={() => turn('front')}>
          {details}
        </ProductCardBack>
      ) : shown === 'sizeGuide' && product.sizeChart ? (
        <SizeGuideFace title={product.title} sizeChart={product.sizeChart} onFace={turn} />
      ) : (
        <ProductCardFront
          product={product}
          pickedVariantId={pickedVariantId}
          onPickSize={onPickSize}
          onDetails={() => turn('details')}
          onSizeGuide={() => turn('sizeGuide')}
          interactive
          sizeHint={sizeHint}
          photoLayout={photoLayout}
          photoZoom={photoZoom}
        />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  face: { flex: 1 },
});
