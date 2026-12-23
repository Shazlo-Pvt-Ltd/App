import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, useCompetingGestures } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import { useTranslation } from '../../../lib/i18n';
import { FlippableProductCard, ProductCardFront, type CardFace, type CardProduct } from '../../../ui';
import type { DeckCard } from '../domain/deck';
import { useCardZoom } from '../hooks/useCardZoom';
import { useSwipeCard, type ReleaseOutcome, type SwipeDirection } from '../hooks/useSwipeCard';
import type { SwipeAction } from '../swipe-events/domain/queue';
import { SwipeFeedback } from './SwipeFeedback';

export interface SwipeDeckProps {
  cards: readonly DeckCard<CardProduct>[];
  pickedSizes: Readonly<Record<string, string>>;
  onPickSize: (productId: string, variantId: string | null) => void;
  /** Called once the card has flown off; false brings it back. */
  onSwipe: (action: SwipeAction) => boolean;
  /** Asked before an up-swipe flies: false keeps the card (a guest, no size, sold out). */
  canUpSwipe: (product: CardProduct, pickedVariantId: string | null) => boolean;
  /** Asked before a down-swipe (save to a closet) flies: false keeps the card (a guest). */
  canDownSwipe: (product: CardProduct) => boolean;
  /** The sections on the details back of the top card. */
  renderDetails: (productId: string) => ReactNode;
}

/** The card under the top one, drawn slightly smaller so the deck reads as a stack. */
const NEXT_CARD_SCALE = 0.96;
/** A like or a pass leaves on the UI thread at once; up and down ask first. */
const FLY_AT_ONCE: readonly SwipeDirection[] = ['LIKE', 'DISLIKE'];

/**
 * The swipe deck (architecture section 12). The top card follows the finger on the UI thread
 * (useSwipeCard); React hears of a swipe once, when the card has flown off. Only the top two cards
 * are drawn. The details button and the Size guide link turn the top card over in place; it is
 * not swiped while either back shows, and screen readers lose the swipe actions then too.
 *
 * While a finger drags the top card it dims and shows the swipe's mark (SwipeFeedback); two fingers
 * pinch its photo instead (useCardZoom). The pan and the pinch race, so a pinch never swipes and a
 * swipe never zooms; neither works while a back shows.
 */
export function SwipeDeck({
  cards,
  pickedSizes,
  onPickSize,
  onSwipe,
  canUpSwipe,
  canDownSwipe,
  renderDetails,
}: SwipeDeckProps) {
  const top = cards[0];
  const next = cards[1];
  return (
    <View style={styles.deck}>
      {next ? (
        <View style={[StyleSheet.absoluteFill, styles.next]} pointerEvents="none">
          <ProductCardFront
            product={next.product}
            pickedVariantId={pickedSizes[next.product.id] ?? null}
            onPickSize={() => undefined}
            onDetails={() => undefined}
            interactive={false}
          />
        </View>
      ) : null}
      {top ? (
        <TopCard
          key={top.product.id}
          product={top.product}
          pickedVariantId={pickedSizes[top.product.id] ?? null}
          onPickSize={(variantId) => onPickSize(top.product.id, variantId)}
          onSwipe={onSwipe}
          canUpSwipe={canUpSwipe}
          canDownSwipe={canDownSwipe}
          details={renderDetails}
        />
      ) : null}
    </View>
  );
}

interface TopCardProps {
  product: CardProduct;
  pickedVariantId: string | null;
  onPickSize: (variantId: string | null) => void;
  onSwipe: (action: SwipeAction) => boolean;
  canUpSwipe: (product: CardProduct, pickedVariantId: string | null) => boolean;
  canDownSwipe: (product: CardProduct) => boolean;
  details: (productId: string) => ReactNode;
}

function TopCard({ product, pickedVariantId, onPickSize, onSwipe, canUpSwipe, canDownSwipe, details }: TopCardProps) {
  const { t } = useTranslation();
  const [face, setFace] = useState<CardFace>('front');
  // The details (S-12) and the size guide (S-13) both pause swiping.
  const turned = face !== 'front';

  /** Decided on the phone, so the card never waits for the network; the bag is asked after it left. */
  function upSwipe(): ReleaseOutcome {
    return canUpSwipe(product, pickedVariantId) ? 'fly' : 'spring';
  }

  /** The closets are chosen after the card has left; closing unsaved brings it back. */
  function downSwipe(): ReleaseOutcome {
    return canDownSwipe(product) ? 'fly' : 'spring';
  }

  const zoom = useCardZoom({ enabled: !turned, testID: 'deck-pinch' });
  const card = useSwipeCard({
    enabled: !turned,
    testID: 'deck-pan',
    flyAtOnce: FLY_AT_ONCE,
    onRelease: (direction) => {
      if (direction === 'CART') return upSwipe();
      if (direction === 'SAVE') return downSwipe();
      return direction === null ? 'spring' : 'fly';
    },
    // On the JS thread, after the card has flown off. A refused swipe brings it back.
    onFlown: (action) => {
      if (!onSwipe(action)) card.springBack();
    },
  });

  // The first to start wins: a one-finger drag swipes, a two-finger pinch zooms (and stops a drag).
  const gesture = useCompetingGestures(card.gesture, zoom.gesture);

  // Screen readers swipe through these actions; they run the same path as a finger.
  function onAccessibilityAction(event: AccessibilityActionEvent): void {
    if (turned) return;
    switch (event.nativeEvent.actionName) {
      case 'like':
        card.flyOff('LIKE');
        return;
      case 'pass':
        card.flyOff('DISLIKE');
        return;
      case 'addToBag':
        if (upSwipe() === 'fly') card.flyOff('CART');
        return;
      case 'save':
        if (downSwipe() === 'fly') card.flyOff('SAVE');
    }
  }

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[StyleSheet.absoluteFill, card.animatedStyle]}
        onLayout={card.onLayout}
        accessibilityLabel={product.title}
        accessibilityHint={turned ? undefined : t('card.swipeHint')}
        accessibilityActions={
          turned
            ? []
            : [
                { name: 'like', label: t('card.like') },
                { name: 'pass', label: t('card.pass') },
                { name: 'addToBag', label: t('card.addToBag') },
                { name: 'save', label: t('card.save') },
              ]
        }
        onAccessibilityAction={onAccessibilityAction}
        testID="deck-top-card"
      >
        <FlippableProductCard
          product={product}
          pickedVariantId={pickedVariantId}
          onPickSize={onPickSize}
          face={face}
          onFace={setFace}
          details={details(product.id)}
          photoZoom={zoom.scale}
        />
        {turned ? null : (
          <SwipeFeedback
            translateX={card.translateX}
            translateY={card.translateY}
            width={card.width}
            height={card.height}
          />
        )}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  deck: { flex: 1 },
  next: { transform: [{ scale: NEXT_CARD_SCALE }] },
});
