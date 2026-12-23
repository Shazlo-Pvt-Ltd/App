import Ionicons from '@expo/vector-icons/Ionicons';
import { render, screen } from '@testing-library/react-native';

import { renderInScheme, styleOf } from '../../../test/theme';
import { Icon, KitOrIonicon } from '../../primitives/Icon';
import { Text } from '../../primitives/Text';
import type { ColorScheme } from '../../tokens';

/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };

const draw = (ui: React.ReactElement, scheme: ColorScheme) => renderInScheme(ui, scheme);

const textColour = (label: string) => styleOf(screen.getByText(label)).color;

describe('Text in each theme', () => {
  it.each([
    ['light', '#111111'],
    ['dark', '#FFFCE3'],
  ] as const)('draws its default colour in %s as %s', async (scheme, colour) => {
    await draw(<Text>Hello</Text>, scheme);

    expect(textColour('Hello')).toBe(colour);
  });

  it.each(['light', 'dark'] as const)('keeps text on photos white and the fixed ink in %s', async (scheme) => {
    await draw(
      <>
        <Text color="textOnPhoto">On photo</Text>
        <Text color="inkFixed">Ink</Text>
      </>,
      scheme,
    );

    expect(textColour('On photo')).toBe('#FFFFFF');
    expect(textColour('Ink')).toBe('#111111');
  });

  it('is light outside any provider', async () => {
    await render(<Text>Plain</Text>);

    expect(textColour('Plain')).toBe('#111111');
  });
});

describe('Icon in each theme', () => {
  const iconColour = (testID: string) => styleOf(screen.getByTestId(testID, HIDDEN)).color;
  /** The node that draws an Ionicons glyph (a Text holding its character). */
  const ionicon = (name: keyof typeof Ionicons.glyphMap) =>
    screen.getByText(String.fromCodePoint(Ionicons.glyphMap[name] as number), HIDDEN);

  it.each([
    ['light', '#143A5E'],
    ['dark', '#FAB62A'],
  ] as const)('draws brand in %s as %s', async (scheme, colour) => {
    await draw(<Icon name="heart" color="brand" testID="icon" />, scheme);

    expect(iconColour('icon')).toBe(colour);
  });

  it.each([
    ['light', '#143A5E'],
    ['dark', '#FAB62A'],
  ] as const)('resolves an Ionicons name through KitOrIonicon in %s as %s', async (scheme, colour) => {
    await draw(<KitOrIonicon name="paper-plane-outline" size={20} color="brand" />, scheme);

    expect(styleOf(ionicon('paper-plane-outline')).color).toBe(colour);
  });

  it.each([
    ['light', '#143A5E'],
    ['dark', '#FAB62A'],
  ] as const)('resolves a kit name through KitOrIonicon in %s as %s', async (scheme, colour) => {
    await draw(<KitOrIonicon name="check" size={20} color="brand" />, scheme);

    expect(styleOf(ionicon('checkmark')).color).toBe(colour);
  });

  it("draws the Appearance row's contrast glyph", async () => {
    await draw(<Icon name="contrast" testID="contrast" />, 'dark');

    expect(screen.getByTestId('contrast', HIDDEN)).toHaveTextContent(
      String.fromCodePoint(Ionicons.glyphMap['contrast-outline'] as number),
    );
    expect(styleOf(ionicon('contrast-outline')).color).toBe('#FFFCE3');
  });
});
