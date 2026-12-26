import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { fontFamily } from '../../../ui';
import { AboutScreen } from '../screens/AboutScreen';
import { HelpScreen } from '../screens/HelpScreen';

beforeAll(() => {
  initI18n();
});

/** Every host node of a tree, parents first. */
function hostNodes(tree: HostTree | HostNode): HostNode[] {
  const roots = tree === null ? [] : Array.isArray(tree) ? tree : [tree];
  return roots.flatMap((node) => [
    node,
    ...hostNodes((node.children ?? []).filter((child): child is HostNode => typeof child !== 'string')),
  ]);
}

/** The icons of a tree (each a tinted picture). */
const iconsIn = (tree: HostTree | HostNode) => hostNodes(tree).filter((node) => styleOf(node).tintColor !== undefined);

/** Every border colour drawn in a tree. */
const borderColoursIn = (tree: HostTree) =>
  hostNodes(tree).flatMap((node) =>
    Object.entries(styleOf(node))
      .filter(([key]) => /^border\w*Color$/.test(key))
      .map(([, value]) => value),
  );

/** The screen's root (its SafeAreaView). */
const rootOf = (tree: HostTree) => hostNodes(tree)[0] as HostNode;

const byTestId = (tree: HostTree, testID: string) => {
  const found = hostNodes(tree).find((node) => node.props.testID === testID);
  if (!found) throw new Error(`No node with testID ${testID}`);
  return found;
};

let openURL: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});

describe('AboutScreen', () => {
  const onBack = jest.fn();
  const open = () => render(<AboutScreen onBack={onBack} />);

  it("shows the design's title and logo with the app's own story", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'About us' })).toBeTruthy();
    expect(screen.getByLabelText('Shazlo')).toHaveStyle({ width: 204, height: 59 });
    expect(screen.getByText(/So we made shopping feel like discovering/)).toBeTruthy();
    expect(screen.getByText(/We help small brands get seen/)).toBeTruthy();
    expect(screen.getByText('Made in Ahmedabad')).toBeTruthy();
    expect(screen.getByText(/Started in 2025 by Pranav, Nabyendu and Darsh/)).toBeTruthy();
    expect(screen.getByText('Shazlo Private Limited')).toBeTruthy();
  });

  it('sets the story in the type of S-42', async () => {
    await open();
    // The story in ink, the other paragraphs in the secondary grey, all 16 on a 23.2 line.
    expect(screen.getByText(/So we made shopping feel like discovering/)).toHaveStyle({
      fontSize: 16,
      lineHeight: 23.2,
      color: lightColors.textPrimary,
    });
    expect(screen.getByText(/We help small brands get seen/)).toHaveStyle({
      fontSize: 16,
      lineHeight: 23.2,
      color: lightColors.textSecondary,
    });
    expect(screen.getByText('Made in Ahmedabad')).toHaveStyle({ fontSize: 16, fontFamily: fontFamily.bold });
    expect(screen.getByText('Shazlo Private Limited')).toHaveStyle({ fontSize: 13, color: lightColors.textTertiary });
  });

  it('opens the website and writes to the contact address', async () => {
    await open();
    await fireEvent.press(screen.getByRole('link', { name: 'Website' }));
    await fireEvent.press(screen.getByRole('link', { name: 'Contact us' }));
    expect(openURL).toHaveBeenNthCalledWith(1, 'https://shazlo.store');
    expect(openURL).toHaveBeenNthCalledWith(2, 'mailto:connect@shazlo.store');
  });

  it('a link that cannot be opened leaves the screen as it was', async () => {
    openURL.mockRejectedValueOnce(new Error('No app can open this'));
    await open();
    await fireEvent.press(screen.getByRole('link', { name: 'Website' }));
    expect(screen.getByRole('header', { name: 'About us' })).toBeTruthy();
  });

  it('leaves out the Instagram row while its address is unknown', async () => {
    await open();
    expect(screen.queryByRole('link', { name: 'Instagram' })).toBeNull();
  });

  it('the back arrow goes back', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('HelpScreen', () => {
  const handlers = { onBack: jest.fn(), onOrders: jest.fn(), onClosets: jest.fn() };
  const open = () => render(<HelpScreen {...handlers} />);

  it("shows the design's questions and contact card", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Help and support' })).toBeTruthy();
    expect(screen.getByText('COMMON QUESTIONS')).toBeTruthy();
    expect(screen.getByText('Still need help?')).toBeTruthy();
    expect(screen.getByText('connect@shazlo.store')).toBeTruthy();
  });

  it('sends the order and return questions to Orders, and closets to Closets', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Where is my order?' }));
    await fireEvent.press(screen.getByRole('button', { name: 'How do I return something?' }));
    await fireEvent.press(screen.getByRole('button', { name: 'How do closets work?' }));
    expect(handlers.onOrders).toHaveBeenCalledTimes(2);
    expect(handlers.onClosets).toHaveBeenCalledTimes(1);
  });

  it('Email us writes to the support address', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Email us' }));
    expect(openURL).toHaveBeenCalledWith('mailto:connect@shazlo.store');
  });

  it('the back arrow goes back', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
  });
});

describe('AboutScreen in dark (S-42)', () => {
  const ui = <AboutScreen onBack={jest.fn()} />;

  it('draws ink and paper: hairlines, story, paragraphs, chevrons and the company line', async () => {
    const result = await renderInScheme(ui, 'dark');
    const tree = result.toJSON() as HostTree;
    expect(styleOf(rootOf(tree))).toMatchObject({ backgroundColor: '#0E0B09' });
    // The line under the logo, the line over the links and the line under each link.
    const borders = borderColoursIn(tree);
    expect(borders.length).toBeGreaterThanOrEqual(4);
    expect(new Set(borders)).toEqual(new Set(['#2E2622']));
    expect(screen.getByText(/So we made shopping feel like discovering/)).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(/We help small brands get seen/)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Made in Ahmedabad')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(/Started in 2025/)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Website')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Shazlo Private Limited')).toHaveStyle({ color: '#B5AA9C' });
    // The back arrow is paper; the two link chevrons are the tertiary grey.
    const [back, ...chevrons] = iconsIn(tree);
    expect(styleOf(back as HostNode).tintColor).toBe('#FFFCE3');
    expect(chevrons.map((icon) => styleOf(icon).tintColor)).toEqual(['#B5AA9C', '#B5AA9C']);
    expect(findLightOnlyColours(tree)).toEqual([]);
  });

  it('keeps the gold logo as it is', async () => {
    const light = await renderInScheme(ui, 'light');
    const lightLogo = screen.getByLabelText('Shazlo').props as Record<string, unknown>;
    await light.unmount();
    await renderInScheme(ui, 'dark');
    const darkLogo = screen.getByLabelText('Shazlo').props as Record<string, unknown>;
    expect(darkLogo.source).toEqual(lightLogo.source);
    expect(darkLogo.style).toEqual(lightLogo.style);
    expect(styleOf({ props: darkLogo }).tintColor).toBeUndefined();
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});

describe('HelpScreen in dark', () => {
  const ui = <HelpScreen onBack={jest.fn()} onOrders={jest.fn()} onClosets={jest.fn()} />;

  it('moves the contact card to the tile colour and the mail icon to paper', async () => {
    const light = await renderInScheme(ui, 'light');
    const lightTree = light.toJSON() as HostTree;
    expect(styleOf(byTestId(lightTree, 'help-contact')).backgroundColor).toBe('#F5F5F7');
    expect(iconsIn(byTestId(lightTree, 'help-contact')).map((icon) => styleOf(icon).tintColor)).toEqual(['#143A5E']);
    await light.unmount();

    const dark = await renderInScheme(ui, 'dark');
    const tree = dark.toJSON() as HostTree;
    expect(styleOf(rootOf(tree))).toMatchObject({ backgroundColor: '#0E0B09' });
    expect(styleOf(byTestId(tree, 'help-contact')).backgroundColor).toBe('#241D19');
    expect(iconsIn(byTestId(tree, 'help-contact')).map((icon) => styleOf(icon).tintColor)).toEqual(['#FFFCE3']);
    expect(screen.getByText('connect@shazlo.store')).toHaveStyle({ color: '#FFFCE3' });
    expect(new Set(borderColoursIn(tree))).toEqual(new Set(['#2E2622', '#FAB62A']));
    expect(findLightOnlyColours(tree)).toEqual([]);
  });

  it('fills the common questions card like every other card: white in light, #1A1512 in dark', async () => {
    const light = await renderInScheme(ui, 'light');
    expect(styleOf(byTestId(light.toJSON() as HostTree, 'help-questions')).backgroundColor).toBe('#FFFFFF');
    await light.unmount();

    const dark = await renderInScheme(ui, 'dark');
    const card = styleOf(byTestId(dark.toJSON() as HostTree, 'help-questions'));
    expect(card).toMatchObject({ backgroundColor: '#1A1512', borderColor: '#2E2622' });
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
