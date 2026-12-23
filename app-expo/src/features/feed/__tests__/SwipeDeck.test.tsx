import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';
import Animated from 'react-native-reanimated';

import { initI18n } from '../../../lib/i18n';
import type { CardProduct } from '../../../ui';
import { SwipeDeck } from '../components/SwipeDeck';
import { useCardZoom, type CardZoom } from '../hooks/useCardZoom';

beforeAll(() => {
  initI18n();
});

const piece = (id: string): CardProduct => ({
  id,
  title: `Piece ${id}`,
  brandName: null,
  vendor: { name: 'Studio Store' },
  images: [{ url: `https://img.example/${id}.jpg`, position: 0 }],
  variants: [{ id: `${id}-m`, size: 'M', pricePaise: 99_900, mrpPaise: 99_900, inStock: true }],
  minPricePaise: 99_900,
  buyable: true,
  externalUrl: null,
  shareUrl: null,
  rating: null,
  sizeChart: null,
});

const onSwipe = jest.fn(() => true);

async function openDeck() {
  await render(
    <GestureHandlerRootView>
      <SwipeDeck
        cards={[
          { product: piece('a'), slateId: 's', position: 0 },
          { product: piece('b'), slateId: 's', position: 1 },
        ]}
        pickedSizes={{}}
        onPickSize={jest.fn()}
        onSwipe={onSwipe}
        canUpSwipe={() => true}
        canDownSwipe={() => true}
        renderDetails={() => <Text>Details sections</Text>}
      />
    </GestureHandlerRootView>,
  );
  await fireEvent(screen.getByTestId('deck-top-card'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 600 } },
  });
}

const HIDDEN = { includeHiddenElements: true };

beforeEach(() => {
  jest.clearAllMocks();
});

describe('the drag feedback on the top card', () => {
  it('draws the like, pass and closet marks with the lesson words, and nothing for up', async () => {
    await openDeck();
    expect(screen.getByTestId('swipe-mark-LIKE', HIDDEN)).toBeTruthy();
    expect(screen.getByTestId('swipe-mark-DISLIKE', HIDDEN)).toBeTruthy();
    expect(screen.getByTestId('swipe-mark-SAVE', HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId('swipe-mark-CART', HIDDEN)).toBeNull();
    expect(screen.getByText('LIKE', HIDDEN)).toBeTruthy();
    expect(screen.getByText('PASS', HIDDEN)).toBeTruthy();
    expect(screen.getByText('CLOSET', HIDDEN)).toBeTruthy();
    expect(screen.queryByText('BAG', HIDDEN)).toBeNull();
  });

  it('is decorative: no touches, and screen readers never hear it', async () => {
    await openDeck();
    const overlay = screen.getByTestId('swipe-feedback', HIDDEN);
    expect(overlay.props.pointerEvents).toBe('none');
    expect(overlay.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(overlay.props.accessibilityElementsHidden).toBe(true);
    expect(screen.queryByText('LIKE')).toBeNull();
  });

  it('is invisible while the card rests in the middle', async () => {
    await openDeck();
    const dim = screen.getByTestId('swipe-feedback-dim', HIDDEN);
    expect(dim.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ opacity: 0 })]));
  });

  it('is not drawn while the card is turned to its details', async () => {
    await openDeck();
    await fireEvent.press(within(screen.getByTestId('deck-top-card')).getByLabelText('Flip card for details'));
    expect(screen.queryByTestId('swipe-feedback', HIDDEN)).toBeNull();
  });

  it('leaves the swipe working: a drag right still likes the card', async () => {
    await openDeck();
    await act(async () => {
      const pan = createGestureController('deck-pan');
      const at = { translationX: 300, translationY: 0, velocityX: 0, velocityY: 0 };
      pan.begin();
      pan.activate();
      pan.update(at);
      pan.end(at);
      await Promise.resolve();
    });
    expect(onSwipe).toHaveBeenCalledWith('LIKE');
  });
});

describe('the photo zoom on the top card', () => {
  it('zooms only the top card: the card behind it is scenery', async () => {
    await openDeck();
    expect(screen.getAllByTestId('card-photo-zoom', HIDDEN)).toHaveLength(1);
    expect(screen.getAllByTestId('card-shade', HIDDEN)).toHaveLength(1);
  });
});

let zoom: CardZoom;

function ZoomHarness({ enabled }: { enabled: boolean }) {
  const cardZoom = useCardZoom({ enabled, testID: 'zoom-pinch' });
  useEffect(() => {
    zoom = cardZoom;
  });
  return (
    <GestureDetector gesture={cardZoom.gesture}>
      <Animated.View testID="photo" />
    </GestureDetector>
  );
}

const zoomTree = (enabled: boolean) => (
  <GestureHandlerRootView>
    <ZoomHarness enabled={enabled} />
  </GestureHandlerRootView>
);

/** Two fingers pinching to this scale, still down. */
async function pinchTo(scale: number) {
  const pinch = createGestureController('zoom-pinch');
  await act(async () => {
    pinch.begin();
    pinch.activate();
    pinch.update({ scale, focalX: 0, focalY: 0, velocity: 0 });
    await Promise.resolve();
  });
  return pinch;
}

describe('useCardZoom', () => {
  it('scales the photo with the pinch, never below its own size', async () => {
    await render(zoomTree(true));
    await pinchTo(2);
    expect(zoom.scale.value).toBe(2);
    await pinchTo(0.5);
    expect(zoom.scale.value).toBe(1);
  });

  it('springs back to its own size when the fingers let go', async () => {
    await render(zoomTree(true));
    const pinch = await pinchTo(1.8);
    expect(zoom.scale.value).toBe(1.8);
    await act(async () => {
      pinch.end({ scale: 1.8, focalX: 0, focalY: 0, velocity: 0 });
      await Promise.resolve();
    });
    expect(zoom.scale.value).toBe(1);
  });

  it('ignores a pinch while the card is turned over, and resets a zoom when it turns', async () => {
    await render(zoomTree(false));
    await pinchTo(2);
    expect(zoom.scale.value).toBe(1);

    await screen.rerender(zoomTree(true));
    await pinchTo(2);
    expect(zoom.scale.value).toBe(2);
    await screen.rerender(zoomTree(false));
    expect(zoom.scale.value).toBe(1);
  });
});
