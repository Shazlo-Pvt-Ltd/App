/**
 * Test helpers for the theme (Light, Dark, System): render in a scheme, mock the phone's scheme, seed the
 * stored Appearance choice, and two colour sweeps that catch a screen still drawing light colours in dark.
 *
 * Importing this file registers one afterEach that puts the phone's mocked scheme back to light, so
 * mockSystemScheme never leaks into the next test.
 */
import { render, type RenderOptions } from '@testing-library/react-native';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { processColor, StyleSheet, useColorScheme, type StyleProp, type ViewStyle } from 'react-native';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';
import { AppThemeProvider, memoryAppearanceStore, type AppearancePreference, type AppearanceStore } from '../ui/theme';
import { darkColors, darkWashes, lightColors, lightWashes, type ColorScheme, type Wash } from '../ui/tokens';

export { darkColors, darkWashes, lightColors, lightWashes };

// ---------------------------------------------------------------------------------------------------
// Rendering in a scheme
// ---------------------------------------------------------------------------------------------------

/** Native UI is not under test here. */
const noApplyScheme = () => {};

/** Everything below draws in `scheme`, through the real provider with the choice held in memory. */
export function SchemeProvider({ scheme, children }: { scheme: ColorScheme; children: ReactNode }) {
  return (
    <AppThemeProvider key={scheme} store={memoryAppearanceStore(scheme)} applyScheme={noApplyScheme}>
      {children}
    </AppThemeProvider>
  );
}

/** `wrapper` inside `outer`, or `outer` alone. */
function composeWrapper(
  Outer: ComponentType<{ children: ReactNode }>,
  Inner: RenderOptions['wrapper'],
): ComponentType<{ children: ReactNode }> {
  return function Composed({ children }: { children: ReactNode }) {
    return <Outer>{Inner ? <Inner>{children}</Inner> : children}</Outer>;
  };
}

/** Renders `ui` in a scheme, inside any wrapper the options already give. */
export function renderInScheme(ui: ReactElement, scheme: ColorScheme, options: RenderOptions = {}) {
  const InScheme = ({ children }: { children: ReactNode }) => (
    <SchemeProvider scheme={scheme}>{children}</SchemeProvider>
  );
  return render(ui, { ...options, wrapper: composeWrapper(InScheme, options.wrapper) });
}

/**
 * Renders `ui` under a real AppThemeProvider whose stored choice is `preference`. Returns the store (its
 * write is a spy) and the applyScheme mock with the render result, for assertions.
 */
export async function renderWithAppearance(
  ui: ReactElement,
  preference: AppearancePreference,
  options: RenderOptions = {},
) {
  const store: AppearanceStore = memoryAppearanceStore(preference);
  jest.spyOn(store, 'write');
  const applyScheme = jest.fn<void, ['light' | 'dark' | 'auto']>();
  const WithAppearance = ({ children }: { children: ReactNode }) => (
    <AppThemeProvider store={store} applyScheme={applyScheme}>
      {children}
    </AppThemeProvider>
  );
  const result = await render(ui, { ...options, wrapper: composeWrapper(WithAppearance, options.wrapper) });
  return { ...result, store, applyScheme };
}

/** A node's style, flattened. */
export function styleOf(node: { props: { style?: unknown } }): Record<string, unknown> {
  return (StyleSheet.flatten(node.props.style as StyleProp<ViewStyle>) ?? {}) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------------------------------
// The phone's scheme and the stored choice
// ---------------------------------------------------------------------------------------------------

/**
 * Mocks the phone's scheme (react-native's useColorScheme, a jest.fn from the preset). Use this, never a
 * bare mockReturnValue: that leaks into later tests, and mockReset drops the preset's 'light'.
 */
export function mockSystemScheme(scheme: 'light' | 'dark' | null) {
  jest.mocked(useColorScheme).mockImplementation(() => scheme);
}

// Once per test file that imports this module: back to the preset's light phone after every test.
afterEach(() => {
  jest.mocked(useColorScheme).mockImplementation(() => 'light');
});

/** Stores an Appearance choice in the mocked MMKV prefs, for renderRouter tests (the app reads it at start). */
export function setStoredAppearance(preference: AppearancePreference) {
  openPrefs().setString(PREF_KEYS.appearance, preference);
}

/** Removes the stored Appearance choice, so the app starts on System. */
export function clearStoredAppearance() {
  openPrefs().remove(PREF_KEYS.appearance);
}

// ---------------------------------------------------------------------------------------------------
// Colour sweeps
// ---------------------------------------------------------------------------------------------------

/** A host node as toJSON gives it. */
export interface HostNode {
  type: string;
  props: Record<string, unknown>;
  children: (HostNode | string)[] | null;
}

/** What toJSON returns: one node, several (a fragment), or nothing. */
export type HostTree = HostNode | HostNode[] | null;

/** A colour as the native side gets it, or null for one that cannot be compared (a PlatformColor). */
function processed(value: unknown): number | null {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return null;
  const result = processColor(value);
  return typeof result === 'number' ? result : null;
}

/** Transparent (any colour at alpha 0) is never counted: bannerBorder and pillBorder are transparent in light. */
function isTransparent(value: number) {
  return value >>> 24 === 0;
}

function countable(value: unknown): number | null {
  const colour = processed(value);
  return colour === null || isTransparent(colour) ? null : colour;
}

const washColours = (washes: Record<string, Wash>) => Object.values(washes).flatMap((wash) => [...wash.colors]);

function colourSet(values: readonly string[]): Set<number> {
  const set = new Set<number>();
  values.forEach((value) => {
    const colour = countable(value);
    if (colour !== null) set.add(colour);
  });
  return set;
}

/**
 * The processed values that appear in the light palette or washes and nowhere in the dark ones. One of
 * these on a dark screen is a colour that was not converted.
 */
export const LIGHT_ONLY: ReadonlySet<number> = (() => {
  const dark = colourSet([...Object.values(darkColors), ...washColours(darkWashes)]);
  const light = colourSet([...Object.values(lightColors), ...washColours(lightWashes)]);
  return new Set([...light].filter((colour) => !dark.has(colour)));
})();

/**
 * Values the diff sweep allows by default: those of tokens that are the same in both themes, unless the
 * value is also the light value of a token that changes. So #FFFFFF (textOnPhoto, but also the light
 * background), #111111 (inkFixed, but also light text) and #143A5E (badgeText, but also light brand) are
 * never allowed by default.
 */
export const DEFAULT_ALLOW: ReadonlySet<number> = (() => {
  const same: string[] = [];
  const changingLight: string[] = [];
  (Object.keys(lightColors) as (keyof typeof lightColors)[]).forEach((key) => {
    if (processed(lightColors[key]) === processed(darkColors[key])) same.push(lightColors[key]);
    else changingLight.push(lightColors[key]);
  });
  (Object.keys(lightWashes) as (keyof typeof lightWashes)[]).forEach((key) => {
    const light: readonly string[] = lightWashes[key].colors;
    const dark: readonly string[] = darkWashes[key].colors;
    const unchanged =
      light.length === dark.length && light.every((colour, i) => processed(colour) === processed(dark[i]));
    (unchanged ? same : changingLight).push(...light);
  });
  const changing = colourSet(changingLight);
  return new Set([...colourSet(same)].filter((colour) => !changing.has(colour)));
})();

/** One colour on one node. `prop` is `style.backgroundColor`, `placeholderTextColor`, `colors[1]`… */
interface NodeColour {
  prop: string;
  value: string | number;
  colour: number;
}

const COLOUR_PROPS = ['color', 'placeholderTextColor', 'tintColor'] as const;

function isStyleColourKey(key: string) {
  return key === 'color' || key === 'backgroundColor' || key === 'tintColor' || /^border\w*Color$/.test(key);
}

/** Every colour a host node draws with. shadowColor is left out: shadows keep their colour in both themes. */
function coloursOf(node: HostNode): NodeColour[] {
  const found: NodeColour[] = [];
  const add = (prop: string, value: unknown) => {
    const colour = countable(value);
    if (colour !== null) found.push({ prop, value: value as string | number, colour });
  };
  Object.entries(styleOf(node)).forEach(([key, value]) => {
    if (isStyleColourKey(key)) add(`style.${key}`, value);
  });
  COLOUR_PROPS.forEach((prop) => add(prop, node.props[prop]));
  const gradient = node.props.colors;
  if (Array.isArray(gradient)) gradient.forEach((value, i) => add(`colors[${i}]`, value));
  return found;
}

const elementChildren = (node: HostNode) =>
  (node.children ?? []).filter((child): child is HostNode => typeof child !== 'string');

const testIdOf = (node: HostNode) => (typeof node.props.testID === 'string' ? node.props.testID : undefined);

/** A virtual root over whatever toJSON returned. */
function rootOf(tree: HostTree): HostNode {
  return { type: '#root', props: {}, children: tree === null ? [] : Array.isArray(tree) ? tree : [tree] };
}

function walkHost(node: HostNode, path: string, visit: (node: HostNode, path: string) => void) {
  visit(node, path);
  elementChildren(node).forEach((child, i) => walkHost(child, `${path}/${i}:${child.type}`, visit));
}

/** A light colour that no dark palette has, found on a node. */
export interface LightOnlyColour {
  type: string;
  testID: string | undefined;
  prop: string;
  value: string | number;
}

/**
 * Every colour prop in the tree whose value only the light palette has. LIMIT: it cannot see the most
 * likely misses, because #FFFFFF, #111111, #143A5E and #FAB62A are dark values too; use diffColours.
 */
export function findLightOnlyColours(tree: HostTree): LightOnlyColour[] {
  const found: LightOnlyColour[] = [];
  walkHost(rootOf(tree), '', (node) => {
    coloursOf(node).forEach(({ prop, value, colour }) => {
      if (LIGHT_ONLY.has(colour)) found.push({ type: node.type, testID: testIdOf(node), prop, value });
    });
  });
  return found;
}

export interface DiffAllow {
  /** Subtrees (by testID) that keep their colours on purpose, such as a card's photo. */
  testIDs?: readonly string[];
  /** Colours (any form processColor reads) allowed to stay the same. */
  values?: readonly string[];
}

/** A colour that is the same in the light and the dark render. */
export interface UnchangedColour {
  type: string;
  testID: string | undefined;
  path: string;
  prop: string;
  value: string | number;
}

/** A node the sweep could not pair, so its colours went unchecked. */
export interface ShapeMismatch {
  path: string;
  reason: 'shape';
  type: string;
  testID: string | undefined;
  /** Which render the node is in. */
  side: 'light' | 'dark' | 'both';
}

export type ColourDiff = UnchangedColour | ShapeMismatch;

/**
 * Splits what is below `node` (not `node` itself): `tagged` holds the outermost nodes with a testID,
 * with their paths, and `untagged` every node outside all of them, which cannot be paired.
 */
function splitByTestId(node: HostNode, path: string) {
  const tagged = new Map<string, { node: HostNode; path: string }>();
  const untagged: HostNode[] = [];
  const visit = (current: HostNode, currentPath: string) => {
    elementChildren(current).forEach((child, i) => {
      const childPath = `${currentPath}/${i}:${child.type}`;
      const id = testIdOf(child);
      if (id !== undefined) {
        if (!tagged.has(id)) tagged.set(id, { node: child, path: childPath });
      } else {
        untagged.push(child);
        visit(child, childPath);
      }
    });
  };
  visit(node, path);
  return { tagged, untagged };
}

/**
 * Walks a light and a dark host tree in parallel (paired by child position) and returns every colour
 * prop whose value is identical in both, unless it sits in an allowed subtree, or the value is allowed
 * (allow.values or DEFAULT_ALLOW). Where the shapes differ it pairs nodes by testID instead, and reports
 * what it cannot pair as `{ reason: 'shape' }`: a testID found on one side only, or, once for the
 * mismatched node, any untagged node there that draws a colour which is not allowed (a colourless wrapper
 * is not reported). 'transparent' and shadows are never counted.
 */
export function diffColours(lightTree: HostTree, darkTree: HostTree, { allow = {} }: { allow?: DiffAllow } = {}) {
  const allowedIds = new Set(allow.testIDs ?? []);
  const allowedValues = new Set([...DEFAULT_ALLOW, ...colourSet(allow.values ?? [])]);
  const found: ColourDiff[] = [];
  const isAllowedNode = (node: HostNode) => {
    const id = testIdOf(node);
    return id !== undefined && allowedIds.has(id);
  };

  const compare = (light: HostNode, dark: HostNode, path: string) => {
    const darkColours = new Map(coloursOf(dark).map(({ prop, colour }) => [prop, colour]));
    coloursOf(light).forEach(({ prop, value, colour }) => {
      if (darkColours.get(prop) === colour && !allowedValues.has(colour)) {
        found.push({ type: light.type, testID: testIdOf(light), path, prop, value });
      }
    });
  };

  const shape = (node: HostNode, path: string, side: ShapeMismatch['side']) =>
    found.push({ path, reason: 'shape', type: node.type, testID: testIdOf(node), side });

  /** Whether any of these nodes draws a colour that a pairing could have reported. */
  const drawsColour = (nodes: HostNode[]) =>
    nodes.some((node) => coloursOf(node).some(({ colour }) => !allowedValues.has(colour)));

  const walk = (light: HostNode, dark: HostNode, path: string) => {
    if (isAllowedNode(light) || isAllowedNode(dark)) return;
    const lightChildren = elementChildren(light);
    const darkChildren = elementChildren(dark);
    if (light.type === dark.type) compare(light, dark, path);
    if (light.type === dark.type && lightChildren.length === darkChildren.length) {
      lightChildren.forEach((child, i) => walk(child, darkChildren[i] as HostNode, `${path}/${i}:${child.type}`));
      return;
    }
    // The shapes differ: pair what has a testID, report the rest.
    const { tagged: lightIds, untagged: lightLoose } = splitByTestId(light, path);
    const { tagged: darkIds, untagged: darkLoose } = splitByTestId(dark, path);
    if (lightIds.size === 0 && darkIds.size === 0) {
      shape(light, path, 'both');
      return;
    }
    // Nodes outside every testID cannot be paired. Nodes of different types were not compared either.
    const unpairedType = light.type !== dark.type;
    const lightUnchecked = drawsColour(unpairedType ? [light, ...lightLoose] : lightLoose);
    const darkUnchecked = drawsColour(unpairedType ? [dark, ...darkLoose] : darkLoose);
    if (lightUnchecked && darkUnchecked) shape(light, path, 'both');
    else if (lightUnchecked) shape(light, path, 'light');
    else if (darkUnchecked) shape(dark, path, 'dark');
    lightIds.forEach((entry, id) => {
      const pair = darkIds.get(id);
      if (pair) walk(entry.node, pair.node, entry.path);
      else if (!allowedIds.has(id)) shape(entry.node, entry.path, 'light');
    });
    darkIds.forEach((entry, id) => {
      if (!lightIds.has(id) && !allowedIds.has(id)) shape(entry.node, entry.path, 'dark');
    });
  };

  walk(rootOf(lightTree), rootOf(darkTree), '');
  return found;
}

/**
 * Renders `ui` in light, then in dark (each unmounted once its tree is captured), and returns the
 * colours that did not change (diffColours).
 */
export async function findUnchangedColours(
  ui: ReactElement,
  { allow, wrapper }: { allow?: DiffAllow; wrapper?: RenderOptions['wrapper'] } = {},
) {
  const capture = async (scheme: ColorScheme) => {
    const result = await renderInScheme(ui, scheme, { wrapper });
    const tree = result.toJSON() as HostTree;
    await result.unmount();
    return tree;
  };
  const light = await capture('light');
  const dark = await capture('dark');
  return diffColours(light, dark, { allow });
}
