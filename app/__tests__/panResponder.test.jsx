// A swipe is measured by the PanResponder it started with. The feed re-renders while a finger is on
// the card (the first touch alone does it), and must not start measuring again.
import React, { useState } from 'react';
import { View } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import usePanResponder from '../src/utils/usePanResponder';

let time;

// What React Native sends for one finger that has moved from `before` to `now`.
function touch(before, now) {
  time += 16;
  const [previousPageX, previousPageY] = before;
  const [currentPageX, currentPageY] = now;
  const finger = {
    touchActive: true, startPageX: 0, startPageY: 0, startTimeStamp: 1,
    previousPageX, previousPageY, previousTimeStamp: time - 16,
    currentPageX, currentPageY, currentTimeStamp: time,
  };
  return {
    nativeEvent: { touches: [{}] },
    touchHistory: {
      touchBank: [finger], numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: time,
    },
  };
}

function Card({ report, make }) {
  const [renders, setRenders] = useState(0);
  const responder = make({
    onStartShouldSetPanResponder: () => true,
    onPanResponderMove: () => setRenders(n => n + 1),
    onPanResponderRelease: (event, { dx, dy }) => report({ dx, dy, renders }),
  });
  return <View {...responder.panHandlers} />;
}

async function swipe(steps, make = usePanResponder) {
  const report = jest.fn();
  let screen;
  await act(async () => { screen = ReactTestRenderer.create(<Card report={report} make={make} />); });
  const card = () => screen.root.findByType(View).props; // what the latest render put on the view
  expect(card().onStartShouldSetResponder(touch(steps[0], steps[0]))).toBe(true);
  await act(async () => card().onResponderGrant(touch(steps[0], steps[0])));
  for (let n = 1; n < steps.length; n += 1) {
    const event = touch(steps[n - 1], steps[n]);
    await act(async () => card().onResponderMove(event));
  }
  const last = steps[steps.length - 1];
  await act(async () => card().onResponderRelease(touch(last, last)));
  return report.mock.calls;
}

beforeEach(() => { time = 1000; });

test('a swipe keeps its full length when every movement renders the card again', async () => {
  const calls = await swipe([[200, 500], [240, 500], [300, 502], [360, 505]]);
  expect(calls).toEqual([[{ dx: 160, dy: 5, renders: 3 }]]);
});

test('the handlers are those of the latest render', async () => {
  const [[{ renders }]] = await swipe([[0, 0], [10, 0], [20, 0]]);
  expect(renders).toBe(2);
});

test('the next swipe starts from nothing', async () => {
  const report = jest.fn();
  let screen;
  await act(async () => { screen = ReactTestRenderer.create(<Card report={report} make={usePanResponder} />); });
  const card = () => screen.root.findByType(View).props;
  for (const end of [150, -90]) {
    await act(async () => card().onResponderGrant(touch([0, 0], [0, 0])));
    const event = touch([0, 0], [end, 0]);
    await act(async () => card().onResponderMove(event));
    await act(async () => card().onResponderRelease(touch([end, 0], [end, 0])));
  }
  expect(report.mock.calls.map(([{ dx }]) => dx)).toEqual([150, -90]);
});

// React Native's own dx stops at the last movement it saw; the finger may have gone on.
const at = (event, pageX, pageY) => ({ ...event, nativeEvent: { ...event.nativeEvent, pageX, pageY } });

test.each([
  ['one finger is measured to where it lifted', 1, { dx: 165, dy: 0 }],
  ['a pinch is not', 2, { dx: 76, dy: 0 }],
])('a release on a busy phone: %s', async (_, fingers, expected) => {
  const report = jest.fn();
  let screen;
  await act(async () => { screen = ReactTestRenderer.create(<Card report={report} make={usePanResponder} />); });
  const card = () => screen.root.findByType(View).props;
  await act(async () => card().onResponderGrant(touch([206, 471], [206, 471])));
  const move = touch([206, 471], [282, 471]);
  move.nativeEvent.touches = Array(fingers).fill({ pageX: 282, pageY: 471 });
  await act(async () => card().onResponderMove(move));
  await act(async () => card().onResponderRelease(at(touch([282, 471], [282, 471]), 371, 471)));
  expect(report.mock.calls[0][0]).toMatchObject(expected);
});

test('what the card does not answer keeps React Native\'s own answer', async () => {
  let responder;
  const Plain = () => { responder = usePanResponder({}); return null; };
  await act(async () => { ReactTestRenderer.create(<Plain />); });
  expect(responder.panHandlers.onStartShouldSetResponder(touch([0, 0], [0, 0]))).toBe(false);
  expect(responder.panHandlers.onResponderTerminationRequest(touch([0, 0], [0, 0]))).toBe(true);
});
