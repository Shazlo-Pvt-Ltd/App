// The looping animations stand still for someone who has asked their phone for less motion, and
// stop when their screen goes away.
import React from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import SwipeSkeleton from '../src/components/SwipeSkeleton';
import LogoLoader from '../src/components/LogoLoader';
import { GlowMarker, SwipeOrb } from '../src/tutorials/tutorialOverlay';

let reduce;
let heard;
let running;

beforeEach(() => {
  reduce = false;
  running = 0;
  heard = [];
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(async () => reduce);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((name, listener) => {
    if (name === 'reduceMotionChanged') heard.push(listener);
    return { remove: () => { heard = heard.filter(one => one !== listener); } };
  });
  // Count the loops that are running, whatever they are made of.
  jest.spyOn(Animated, 'loop').mockImplementation(() => {
    let on = false;
    return {
      start: () => { on = true; running += 1; },
      stop: () => { if (on) running -= 1; on = false; },
    };
  });
});

afterEach(() => jest.restoreAllMocks());

async function show(element) {
  let screen;
  await act(async () => { screen = ReactTestRenderer.create(element); });
  return screen;
}

const LOOPS = [
  ['the loading card', <SwipeSkeleton />],
  ['the loading logo', <LogoLoader />],
  ['the tutorial\'s tap marker', <GlowMarker x={0.5} y={0.5} />],
  ['the tutorial\'s swipe orb', <SwipeOrb direction="right" />],
];

describe.each(LOOPS)('%s', (_name, element) => {
  test('moves, and stops when it goes away', async () => {
    const screen = await show(element);
    expect(running).toBe(1);
    await act(async () => screen.unmount());
    expect(running).toBe(0);
    expect(heard).toHaveLength(0);
  });

  test('stands still with reduced motion', async () => {
    reduce = true;
    const screen = await show(element);
    expect(running).toBe(0);
    expect(screen.toJSON()).not.toBeNull();
  });

  test('follows the setting while it is on the screen', async () => {
    await show(element);
    await act(async () => heard.forEach(listener => listener(true)));
    expect(running).toBe(0);
    await act(async () => heard.forEach(listener => listener(false)));
    expect(running).toBe(1);
  });
});

test('a phone that cannot say how much motion it wants keeps the animations', async () => {
  AccessibilityInfo.isReduceMotionEnabled.mockRejectedValue(new Error('no'));
  await show(<SwipeSkeleton />);
  expect(running).toBe(1);
});
