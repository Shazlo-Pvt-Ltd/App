import { render } from '@testing-library/react-native';
import { processColor, Text, useColorScheme, View } from 'react-native';

import {
  DEFAULT_ALLOW,
  diffColours,
  findLightOnlyColours,
  findUnchangedColours,
  LIGHT_ONLY,
  lightColors,
  mockSystemScheme,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { makeStyles } from '../makeStyles';

const useThemed = makeStyles((c) => ({ box: { backgroundColor: c.card, borderColor: c.border } }));

function Themed({ testID = 'themed' }: { testID?: string }) {
  return <View testID={testID} style={useThemed().box} />;
}

describe('findLightOnlyColours', () => {
  it('finds a light border and ignores white text, which dark keeps on photos', async () => {
    const result = await render(
      <View>
        <View testID="bordered" style={{ borderWidth: 1, borderColor: lightColors.border }} />
        <Text style={{ color: lightColors.textOnPhoto }}>On photo</Text>
      </View>,
    );

    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([
      { type: 'View', testID: 'bordered', prop: 'style.borderColor', value: '#EFEFF2' },
    ]);
  });

  it('never counts transparent', () => {
    expect([...LIGHT_ONLY].some((colour) => colour >>> 24 === 0)).toBe(false);
  });
});

describe('DEFAULT_ALLOW', () => {
  it('never allows a value some changing token has in light', () => {
    // textOnPhoto, inkFixed and badgeText are the same in both themes, but these are also the light
    // background, text and brand.
    ['#FFFFFF', '#111111', '#143A5E'].forEach((value) => {
      expect(DEFAULT_ALLOW.has(processColor(value) as number)).toBe(false);
    });
  });
});

describe('findUnchangedColours', () => {
  it('reports a fixed white background and fixed ink text, which stay the same in dark', async () => {
    const found = await findUnchangedColours(
      <View>
        <View testID="fixed" style={{ backgroundColor: '#FFFFFF' }} />
        <Text testID="ink" style={{ color: lightColors.inkFixed }}>
          Ink
        </Text>
        <Themed />
      </View>,
    );

    expect(found).toEqual([
      { type: 'View', testID: 'fixed', path: '/0:View/0:View', prop: 'style.backgroundColor', value: '#FFFFFF' },
      { type: 'Text', testID: 'ink', path: '/0:View/1:Text', prop: 'style.color', value: '#111111' },
    ]);
  });

  it('does not report a style built with makeStyles', async () => {
    expect(await findUnchangedColours(<Themed />)).toEqual([]);
  });

  it('skips a subtree whose testID is allowed, and a value that is allowed', async () => {
    const found = await findUnchangedColours(
      <View>
        <View testID="photo">
          <Text style={{ color: '#FFFFFF' }}>On photo</Text>
        </View>
        <View testID="logo" style={{ backgroundColor: '#111111' }} />
      </View>,
      { allow: { testIDs: ['photo'], values: ['#111111'] } },
    );

    expect(found).toEqual([]);
  });
});

describe('diffColours', () => {
  it('pairs nodes by testID where the shapes differ, and reports what it cannot pair', () => {
    const view = (testID: string, backgroundColor: string) => ({
      type: 'View',
      props: { testID, style: { backgroundColor } },
      children: null,
    });
    const light: HostTree = {
      type: 'View',
      props: {},
      children: [view('kept', '#FFFFFF'), view('gone', '#EFEFF2')],
    };
    const dark: HostTree = { type: 'View', props: {}, children: [view('kept', '#FFFFFF')] };

    expect(diffColours(light, dark)).toEqual([
      { type: 'View', testID: 'kept', path: '/0:View/0:View', prop: 'style.backgroundColor', value: '#FFFFFF' },
      { path: '/0:View/1:View', reason: 'shape', type: 'View', testID: 'gone', side: 'light' },
    ]);
  });

  const node = (props: Record<string, unknown>, children: HostNode[] | null = null): HostNode => ({
    type: 'View',
    props,
    children,
  });
  const white = { style: { backgroundColor: '#FFFFFF' } };

  it('reports untagged nodes it cannot pair beside a testID, instead of skipping them', () => {
    // A white panel with no testID stays white in dark, beside a card it can pair.
    const light: HostTree = node({}, [node({ testID: 'card', ...white }), node(white)]);
    const dark: HostTree = node({}, [node({ testID: 'card' }), node(white), node(white)]);

    expect(diffColours(light, dark)).toEqual([
      { path: '/0:View', reason: 'shape', type: 'View', testID: undefined, side: 'both' },
    ]);
  });

  it('says which side has the unpaired colour', () => {
    const light: HostTree = node({}, [node({ testID: 'card', ...white })]);
    const dark: HostTree = node({}, [node({ testID: 'card' }), node({}, [node(white)])]);

    expect(diffColours(light, dark)).toEqual([
      { path: '/0:View', reason: 'shape', type: 'View', testID: undefined, side: 'dark' },
    ]);
  });

  it('does not report an untagged wrapper that draws no colour, or only an allowed one', () => {
    const light: HostTree = node({}, [node({ testID: 'card', ...white })]);
    const dark: HostTree = node({}, [
      node({}),
      node({ style: { backgroundColor: '#123456' } }),
      node({ testID: 'card', style: { backgroundColor: '#000000' } }),
    ]);

    expect(diffColours(light, dark, { allow: { values: ['#123456'] } })).toEqual([]);
  });
});

describe('mockSystemScheme', () => {
  it('mocks the phone dark for this test', () => {
    mockSystemScheme('dark');

    expect(useColorScheme()).toBe('dark');
  });

  it('is back to light in the next test', () => {
    expect(useColorScheme()).toBe('light');
  });
});
