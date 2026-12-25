import { render, screen } from '@testing-library/react-native';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { ReactElement } from 'react';
import { Text, View, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SchemeProvider, styleOf, type HostNode } from '../../test/theme';
import type { ColorScheme } from '../../ui';
import { DiscoverIcon, tabIcon, useBadgeStyle, useTabBarStyle } from '../tabBar';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

/** Draws the bar's and the badge's styles on host views, so the test reads them as the navigator gets them. */
function Probe() {
  const bar: ViewStyle = useTabBarStyle();
  const badge = useBadgeStyle();
  return (
    <>
      <View testID="bar" style={bar} />
      <Text testID="badge" style={badge}>
        3
      </Text>
    </>
  );
}

const BagIcon = tabIcon('bag');

async function renderIn(scheme: ColorScheme, ui: ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <SchemeProvider scheme={scheme}>{ui}</SchemeProvider>
    </SafeAreaProvider>,
  );
}

/** The colour the icon is tinted. */
async function iconColour(scheme: ColorScheme, focused: boolean) {
  const { toJSON } = await render(
    <SchemeProvider scheme={scheme}>
      <BagIcon focused={focused} />
    </SchemeProvider>,
  );
  return styleOf(toJSON() as HostNode).tintColor;
}

describe('the tab bar in dark', () => {
  it('is #17120E with a #2E2622 top line', async () => {
    await renderIn('dark', <Probe />);
    const bar = styleOf(screen.getByTestId('bar'));
    expect(bar.backgroundColor).toBe('#17120E');
    expect(bar.borderTopColor).toBe('#2E2622');
  });

  it('draws icons in paper, the selected one in amber', async () => {
    expect(await iconColour('dark', false)).toBe('#FFFCE3');
    expect(await iconColour('dark', true)).toBe('#FAB62A');
  });

  it('draws the bag count in navy on amber, ringed in the bar colour', async () => {
    await renderIn('dark', <Probe />);
    const badge = styleOf(screen.getByTestId('badge'));
    expect(badge.backgroundColor).toBe('#FAB62A');
    expect(badge.color).toBe('#143A5E');
    expect(badge.borderColor).toBe('#17120E');
  });
});

describe('the tab bar in light', () => {
  it('is white with a #EFEFF2 top line', async () => {
    await renderIn('light', <Probe />);
    const bar = styleOf(screen.getByTestId('bar'));
    expect(bar.backgroundColor).toBe('#FFFFFF');
    expect(bar.borderTopColor).toBe('#EFEFF2');
  });

  it('draws icons in ink, the selected one in navy', async () => {
    expect(await iconColour('light', false)).toBe('#111111');
    expect(await iconColour('light', true)).toBe('#143A5E');
  });

  it('draws the bag count in navy on amber, ringed in white', async () => {
    await renderIn('light', <Probe />);
    const badge = styleOf(screen.getByTestId('badge'));
    expect(badge.backgroundColor).toBe('#FAB62A');
    expect(badge.color).toBe('#143A5E');
    expect(badge.borderColor).toBe('#FFFFFF');
  });
});

describe('the tab bar sizes', () => {
  it('stay as the kit draws them, taller by the bottom inset', async () => {
    await renderIn('dark', <Probe />);
    expect(styleOf(screen.getByTestId('bar'))).toMatchObject({
      // The 34 inset takes the place of the design's 18 under the icons.
      height: 54 + 34,
      paddingTop: 6,
      paddingBottom: 34,
      paddingHorizontal: 10,
      borderTopWidth: 1,
      elevation: 0,
    });
    expect(styleOf(screen.getByTestId('badge'))).toMatchObject({
      top: -6,
      end: -6.5,
      minWidth: 18,
      height: 18,
      borderWidth: 1.5,
      fontSize: 10,
      lineHeight: 15,
    });
  });
});

/** The four Discover tiles, as the bundler hands them to Image. */
const TILES = {
  light: {
    active: require('../../../assets/design/tab-discover-active.png') as number,
    idle: require('../../../assets/design/tab-discover.png') as number,
  },
  dark: {
    active: require('../../../assets/design/tab-discover-active-dark.png') as number,
    idle: require('../../../assets/design/tab-discover-dark.png') as number,
  },
};

/** The source and style DiscoverIcon gives its Image. */
async function discoverTile(scheme: ColorScheme, focused: boolean) {
  const { toJSON } = await render(
    <SchemeProvider scheme={scheme}>
      <DiscoverIcon focused={focused} />
    </SchemeProvider>,
  );
  const image = toJSON() as HostNode & { props: { source?: unknown } };
  return { source: image.props.source, style: styleOf(image) };
}

describe('the Discover S tile', () => {
  it('in light keeps the navy tile when selected and the black one otherwise', async () => {
    expect((await discoverTile('light', true)).source).toEqual(TILES.light.active);
    expect((await discoverTile('light', false)).source).toEqual(TILES.light.idle);
  });

  it('in dark is the #241D19 tile, the S amber when selected and paper otherwise', async () => {
    expect((await discoverTile('dark', true)).source).toEqual(TILES.dark.active);
    expect((await discoverTile('dark', false)).source).toEqual(TILES.dark.idle);
  });

  it('never shows a light tile in dark, or a dark one in light', async () => {
    const dark = [TILES.dark.active, TILES.dark.idle];
    const light = [TILES.light.active, TILES.light.idle];
    for (const focused of [true, false]) {
      expect(light).not.toContainEqual((await discoverTile('dark', focused)).source);
      expect(dark).not.toContainEqual((await discoverTile('light', focused)).source);
    }
  });

  it('is 30x30 with radius 5 in both themes', async () => {
    for (const scheme of ['light', 'dark'] as const) {
      expect((await discoverTile(scheme, false)).style).toMatchObject({ width: 30, height: 30, borderRadius: 5 });
    }
  });

  it.each(['tab-discover-dark.png', 'tab-discover-active-dark.png'])(
    '%s is a 200x200 PNG, the size of the light tiles',
    (name) => {
      const png = readFileSync(resolve(__dirname, '../../../assets/design', name));
      // The PNG signature, then the IHDR chunk: width and height are big-endian at bytes 16 and 20.
      expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
      expect(png.readUInt32BE(16)).toBe(200);
      expect(png.readUInt32BE(20)).toBe(200);
    },
  );
});
