import { useRef } from 'react';
import { PanResponder } from 'react-native';

// PanResponder.create for a component that renders again while a finger is down.
//
// A responder adds up the movement itself, so one made on every render starts again from 0 each
// time: the swipe is lost, or taken for a tap. This one is made once, and calls the handlers of the
// latest render. Which handlers there are is decided by the first render.
//
// React Native's release reports the movement as of the last move event. On a busy phone that can be
// far short of where the finger was lifted (a 165-point swipe arrived as 76), so the release of a
// single finger is measured to where it left the screen.
function atLift(event, gesture) {
  const { pageX, pageY } = event.nativeEvent ?? {};
  if (typeof pageX !== 'number' || typeof pageY !== 'number') return gesture;
  return { ...gesture, dx: pageX - gesture.x0, dy: pageY - gesture.y0 };
}

export default function usePanResponder(config) {
  const latest = useRef(config);
  latest.current = config;
  const responder = useRef(null);
  const pinched = useRef(false);
  if (!responder.current) {
    const handlers = Object.fromEntries(
      Object.keys(config).map(name => [name, (...args) => latest.current[name](...args)]),
    );
    if (handlers.onPanResponderRelease) {
      const { onPanResponderGrant: grant, onPanResponderMove: move, onPanResponderRelease: release } = handlers;
      handlers.onPanResponderGrant = (event, gesture) => {
        pinched.current = false;
        grant?.(event, gesture);
      };
      handlers.onPanResponderMove = (event, gesture) => {
        if (event.nativeEvent.touches.length > 1) pinched.current = true;
        move?.(event, gesture);
      };
      // A pinch keeps React Native's figures: the finger lifted last says nothing about it.
      handlers.onPanResponderRelease = (event, gesture) =>
        release(event, pinched.current ? gesture : atLift(event, gesture));
    }
    responder.current = PanResponder.create(handlers);
  }
  return responder.current;
}
