import { useRef } from 'react';
import { PanResponder } from 'react-native';

// PanResponder.create for a component that renders again while a finger is down.
//
// A responder adds up the movement itself, so one made on every render starts again from 0 each
// time: the swipe is lost, or taken for a tap. This one is made once, and calls the handlers of the
// latest render. Which handlers there are is decided by the first render.
export default function usePanResponder(config) {
  const latest = useRef(config);
  latest.current = config;
  const responder = useRef(null);
  if (!responder.current) {
    const handlers = Object.keys(config).map(name => [name, (...args) => latest.current[name](...args)]);
    responder.current = PanResponder.create(Object.fromEntries(handlers));
  }
  return responder.current;
}
