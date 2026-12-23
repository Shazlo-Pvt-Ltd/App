import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';
import Animated from 'react-native-reanimated';

import {
  FLY_OFF_DP,
  useSwipeCard,
  type SwipeCard,
  type SwipeCardOptions,
  type SwipeDirection,
} from '../hooks/useSwipeCard';

const onRelease = jest.fn<ReturnType<SwipeCardOptions['onRelease']>, Parameters<SwipeCardOptions['onRelease']>>();
const onFlown = jest.fn();
const onGrab = jest.fn();
let card: SwipeCard;

interface HarnessProps {
  enabled?: boolean;
  flyAtOnce?: readonly SwipeDirection[];
}

function Harness({ enabled = true, flyAtOnce }: HarnessProps) {
  const swipeCard = useSwipeCard({ enabled, onRelease, onFlown, onGrab, flyAtOnce, testID: 'card-pan' });
  // The tests read the card's position and call it directly.
  useEffect(() => {
    card = swipeCard;
  });
  return (
    <GestureDetector gesture={swipeCard.gesture}>
      <Animated.View testID="card" style={swipeCard.animatedStyle} onLayout={swipeCard.onLayout} />
    </GestureDetector>
  );
}

const tree = (props: HarnessProps) => (
  <GestureHandlerRootView>
    <Harness {...props} />
  </GestureHandlerRootView>
);

/** Mounts a 240x340 card, the swipe lesson's, so the release thresholds are real. */
async function open(props: HarnessProps = {}) {
  await render(tree(props));
  await fireEvent(screen.getByTestId('card'), 'layout', { nativeEvent: { layout: { width: 240, height: 340 } } });
}

/** Lets the JS-thread callbacks run: the release, then the card's flight. */
async function settle() {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

/** Where a finger is: moved this far, and still. */
const fingerAt = (translationX: number, translationY = 0) => ({
  translationX,
  translationY,
  velocityX: 0,
  velocityY: 0,
});

/** A finger dragging the card and letting go. */
const drag = (translationX: number, translationY = 0) =>
  act(async () => {
    const pan = createGestureController('card-pan');
    const at = fingerAt(translationX, translationY);
    pan.begin();
    pan.activate();
    pan.update(at);
    pan.end(at);
    await settle();
  });

/** A finger that has taken the card and moved it, and is still down. */
async function hold(translationX: number, translationY = 0) {
  const pan = createGestureController('card-pan');
  const at = fingerAt(translationX, translationY);
  await act(async () => {
    pan.begin();
    pan.activate();
    pan.update(at);
    await settle();
  });
  return { pan, at };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('useSwipeCard', () => {
  it("flies a release off the screen when the caller says 'fly', then says which way it went", async () => {
    onRelease.mockReturnValue('fly');
    await open();
    await drag(200);
    expect(onGrab).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledWith('LIKE');
    expect(onFlown).toHaveBeenCalledWith('LIKE');
    expect(card.translateX.value).toBe(FLY_OFF_DP);
  });

  it("brings the card back when the caller says 'spring', and reports no flight", async () => {
    onRelease.mockReturnValue('spring');
    await open();
    await drag(-200);
    expect(onRelease).toHaveBeenCalledWith('DISLIKE');
    expect(onFlown).not.toHaveBeenCalled();
    expect(card.translateX.value).toBe(0);
    expect(card.translateY.value).toBe(0);
  });

  it('flies up and down along the card, as the deck does', async () => {
    onRelease.mockReturnValue('fly');
    await open();
    await drag(10, -120);
    expect(onFlown).toHaveBeenCalledWith('CART');
    expect(card.translateY.value).toBe(-FLY_OFF_DP);
    expect(card.translateX.value).toBe(0);
  });

  it('springs back from a drag too short to count, whatever the caller answers', async () => {
    onRelease.mockReturnValue('fly');
    await open();
    await drag(30);
    expect(onRelease).toHaveBeenCalledWith(null);
    expect(onFlown).not.toHaveBeenCalled();
    expect(card.translateX.value).toBe(0);
  });

  it('starts a drag too short to count back at once, then tells the caller', async () => {
    onRelease.mockReturnValue('spring');
    await open();
    const { pan, at } = await hold(30);
    expect(card.translateX.value).toBe(30);
    await act(async () => {
      pan.end(at);
      // Already on its way back before any JS-thread callback has run.
      expect(card.translateX.value).toBe(0);
      expect(onRelease).not.toHaveBeenCalled();
      await settle();
    });
    expect(onRelease).toHaveBeenCalledWith(null);
  });

  it('ignores fingers while disabled', async () => {
    onRelease.mockReturnValue('fly');
    await open({ enabled: false });
    await drag(200);
    expect(onGrab).not.toHaveBeenCalled();
    expect(onRelease).not.toHaveBeenCalled();
    expect(onFlown).not.toHaveBeenCalled();
  });

  it('brings the card back when it is turned off mid-drag, and takes fingers again once turned back on', async () => {
    onRelease.mockReturnValue('fly');
    await open();
    const { pan, at } = await hold(200);
    expect(card.translateX.value).toBe(200);

    await screen.rerender(tree({ enabled: false }));
    expect(card.translateX.value).toBe(0);
    expect(card.translateY.value).toBe(0);
    await act(async () => {
      pan.end(at);
      await settle();
    });
    expect(onRelease).not.toHaveBeenCalled();
    expect(onFlown).not.toHaveBeenCalled();

    await screen.rerender(tree({ enabled: true }));
    await drag(200);
    expect(onRelease).toHaveBeenCalledWith('LIKE');
    expect(onFlown).toHaveBeenCalledWith('LIKE');
  });

  it('springs a pan the system cancels back, however far it went, and never flies it', async () => {
    onRelease.mockReturnValue('fly');
    await open();
    const { pan, at } = await hold(200);
    await act(async () => {
      pan.cancel(at);
      await settle();
    });
    expect(onRelease).toHaveBeenCalledWith(null);
    expect(onFlown).not.toHaveBeenCalled();
    expect(card.translateX.value).toBe(0);
    expect(card.translateY.value).toBe(0);
  });

  it('flies the flyAtOnce ways off without asking, and still asks about the others', async () => {
    onRelease.mockReturnValue('spring');
    await open({ flyAtOnce: ['LIKE', 'DISLIKE'] });
    const { pan, at } = await hold(-200);
    await act(async () => {
      pan.end(at);
      // On its way before any JS-thread callback has run, as the deck's likes and passes are.
      expect(card.translateX.value).toBe(-FLY_OFF_DP);
      await settle();
    });
    expect(onRelease).not.toHaveBeenCalled();
    expect(onFlown).toHaveBeenCalledWith('DISLIKE');

    await act(async () => {
      card.springBack();
      await settle();
    });
    await drag(10, -120);
    expect(onRelease).toHaveBeenCalledWith('CART');
    expect(onFlown).toHaveBeenCalledTimes(1);
    expect(card.translateY.value).toBe(0);
  });

  it('ignores another drag once the card has flown, until it is brought back', async () => {
    onRelease.mockReturnValue('fly');
    await open();
    await drag(200);
    await drag(-200);
    expect(onRelease).toHaveBeenCalledTimes(1);

    await act(async () => {
      card.springBack();
      await settle();
    });
    await drag(-200);
    expect(onRelease).toHaveBeenLastCalledWith('DISLIKE');
    expect(onFlown).toHaveBeenLastCalledWith('DISLIKE');
  });

  it('flies off without a finger, as a screen reader action does', async () => {
    await open();
    await act(async () => {
      card.flyOff('SAVE');
      await settle();
    });
    expect(onRelease).not.toHaveBeenCalled();
    expect(onFlown).toHaveBeenCalledWith('SAVE');
    expect(card.translateY.value).toBe(FLY_OFF_DP);
  });
});
