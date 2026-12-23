import { Image } from 'expo-image';
import { useEffect, useState } from 'react';

import { useScheme } from '../../../ui';

/** Transparent, so the page's own background shows. In dark, a light rim keeps the black shapes visible. */
const CLIPS = {
  light: require('../../../../assets/design/crown-sword.webp') as number,
  dark: require('../../../../assets/design/crown-sword-dark.webp') as number,
};
/** 16:9 like the clip, a little larger than the version line it stands in for. */
const SIZE = { width: 96, height: 54 };
/** The length of the clip, an animated image that plays once and rests on its last frame. */
const CLIP_MS = 7_000;
/** If the image never reports that it is showing, it still goes away. */
const GIVE_UP_MS = 9_000;

/** Plays the clip once and reports when it ended or could not be shown. */
export function VersionClip({ onDone }: { onDone: () => void }) {
  const scheme = useScheme();
  const [showing, setShowing] = useState(false);

  useEffect(() => {
    const timer = setTimeout(onDone, showing ? CLIP_MS : GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [onDone, showing]);

  return (
    <Image
      testID="version-clip"
      source={CLIPS[scheme]}
      contentFit="cover"
      // A cached animation could come back on its last frame.
      cachePolicy="none"
      onDisplay={() => setShowing(true)}
      onError={onDone}
      accessible={false}
      style={SIZE}
    />
  );
}
