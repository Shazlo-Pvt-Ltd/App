import { useCallback, useRef, useState } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { env } from '../../../lib/env';
import { useTranslation } from '../../../lib/i18n';
import { Text } from '../../../ui';
import { VersionClip } from './VersionClip';

const TAPS = 3;
/** The longest pause between two taps that still count together. */
const TAP_GAP_MS = 600;
/** Up to the Delete link's touch area above, and to the tab bar below. */
const TAP_SLOP = { top: 6, bottom: 15, left: 24, right: 24 };

/** The app version at the foot of Profile. Three quick taps play a short clip in its place, once. */
export function VersionLine({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  const taps = useRef({ count: 0, at: 0 });
  const [playing, setPlaying] = useState(false);
  const stop = useCallback(() => setPlaying(false), []);

  function tap(): void {
    const now = Date.now();
    const count = now - taps.current.at <= TAP_GAP_MS ? taps.current.count + 1 : 1;
    taps.current = { count: count % TAPS, at: now };
    if (count === TAPS) setPlaying(true);
  }

  if (playing) {
    return (
      <View style={style}>
        <VersionClip onDone={stop} />
      </View>
    );
  }
  return (
    // Not a control to a screen reader: it reads the version as plain text.
    <Pressable accessible={false} hitSlop={TAP_SLOP} onPress={tap} style={style}>
      <Text variant="monoSmall" color="textTertiary">
        {t('profile.version', { version: env().appVersion })}
      </Text>
    </Pressable>
  );
}
