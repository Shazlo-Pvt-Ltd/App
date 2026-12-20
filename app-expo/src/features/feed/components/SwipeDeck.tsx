import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useTranslation } from '../../../lib/i18n';
import { FlippableProductCard, ProductCardFront, type CardProduct } from '../../../ui';
import type { DeckCard } from '../domain/deck';
import { classifySwipe } from '../domain/classifySwipe';
import type { SwipeAction } from '../swipe-events/domain/queue';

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
  /** The sections on the back of the top card, shown when it is flipped. */
  renderDetails: (productId: string) => ReactNode;
}

const FLY_OFF_DP = 700;
const FLY_OFF_MS = 220;
const ROTATE_DEG_PER_DP = 1 / 20;
/** The card under the top one, drawn slightly smaller so the deck reads as a stack. */
const NEXT_CARD_SCALE = 0.96;

/**
 * The swipe deck (architecture section 12). The top card follows the finger on the UI thread;
 * React hears of a swipe once, when the card has flown off. Only the top two cards are drawn.
 * The details button turns the top card over in place; it is not swiped while its back shows.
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
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const width = useSharedValue(1);
  const height = useSharedValue(1);
  const [flipped, setFlipped] = useState(false);

  function springBack(): void {
    x.value = withSpring(0);
    y.value = withSpring(0);
  }

  /** On the JS thread, after the card has flown off. A refused swipe brings it back. */
  function commit(action: SwipeAction): void {
    if (!onSwipe(action)) springBack();
  }

  function flyOff(action: SwipeAction): void {
    const done = (finished?: boolean) => {
      'worklet';
      if (finished) scheduleOnRN(commit, action);
    };
    if (action === 'CART' || action === 'SAVE') {
      x.value = withTiming(0, { duration: FLY_OFF_MS });
      y.value = withTiming(action === 'CART' ? -FLY_OFF_DP : FLY_OFF_DP, { duration: FLY_OFF_MS }, done);
      return;
    }
    x.value = withTiming((action === 'LIKE' ? 1 : -1) * FLY_OFF_DP, { duration: FLY_OFF_MS }, done);
  }

  /** Decided on the phone, so the card never waits for the network; the bag is asked after it left. */
  function upSwipe(): void {
    if (canUpSwipe(product, pickedVariantId)) flyOff('CART');
    else springBack();
  }

  /** The closets are chosen after the card has left; closing unsaved brings it back. */
  function downSwipe(): void {
    if (canDownSwipe(product)) flyOff('SAVE');
    else springBack();
  }

  const pan = usePanGesture({
    testID: 'deck-pan',
    enabled: !flipped,
    onUpdate: (event) => {
      x.value = event.translationX;
      y.value = event.translationY;
    },
    onDeactivate: (event) => {
      const action = classifySwipe({
        translationX: event.translationX,
        translationY: event.translationY,
        velocityX: event.velocityX,
        velocityY: event.velocityY,
        width: width.value,
        height: height.value,
      });
      if (action === 'LIKE' || action === 'DISLIKE') {
        x.value = withTiming((action === 'LIKE' ? 1 : -1) * FLY_OFF_DP, { duration: FLY_OFF_MS }, (finished) => {
          if (finished) scheduleOnRN(commit, action);
        });
        y.value = withTiming(event.translationY, { duration: FLY_OFF_MS });
        return;
      }
      if (action === 'CART') {
        scheduleOnRN(upSwipe);
        return;
      }
      if (action === 'SAVE') {
        scheduleOnRN(downSwipe);
        return;
      }
      x.value = withSpring(0);
      y.value = withSpring(0);
    },
  });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { rotate: `${x.value * ROTATE_DEG_PER_DP}deg` }],
  }));

  function onLayout(event: LayoutChangeEvent): void {
    width.value = event.nativeEvent.layout.width;
    height.value = event.nativeEvent.layout.height;
  }

  // Screen readers swipe through these actions; they run the same path as a finger.
  function onAccessibilityAction(event: AccessibilityActionEvent): void {
    if (flipped) return;
    switch (event.nativeEvent.actionName) {
      case 'like':
        flyOff('LIKE');
        return;
      case 'pass':
        flyOff('DISLIKE');
        return;
      case 'addToBag':
        upSwipe();
        return;
      case 'save':
        downSwipe();
    }
  }

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[StyleSheet.absoluteFill, style]}
        onLayout={onLayout}
        accessibilityLabel={product.title}
        accessibilityHint={flipped ? undefined : t('card.swipeHint')}
        accessibilityActions={
          flipped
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
          flipped={flipped}
          onFlip={setFlipped}
          details={details(product.id)}
        />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  deck: { flex: 1 },
  next: { transform: [{ scale: NEXT_CARD_SCALE }] },
});
