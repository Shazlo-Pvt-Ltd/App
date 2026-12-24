import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

// true when the person has asked their phone for less motion ("Remove animations" on Android,
// "Reduce Motion" on iPhone), false when not, and null until the phone has answered.
export default function useReduceMotion() {
  const [reduce, setReduce] = useState(null);

  useEffect(() => {
    let here = true;
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then(value => { if (here) setReduce(value); });
    return () => {
      here = false;
      listener.remove();
    };
  }, []);

  return reduce;
}
