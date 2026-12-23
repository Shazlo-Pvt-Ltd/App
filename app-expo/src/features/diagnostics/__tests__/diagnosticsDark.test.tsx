import { screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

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
import { EmailCredentials } from '../components/EmailCredentials';
import { SwipeTestCard } from '../components/SwipeTestCard';

beforeAll(() => {
  initI18n();
});

/** Every host node of a tree, parents first. */
function hostNodes(tree: HostTree): HostNode[] {
  const roots = tree === null ? [] : Array.isArray(tree) ? tree : [tree];
  return roots.flatMap((node) => [
    node,
    ...hostNodes((node.children ?? []).filter((child): child is HostNode => typeof child !== 'string')),
  ]);
}

// The developer screen has no design: these only check that its own colours follow the theme.
describe('EmailCredentials', () => {
  const ui = <EmailCredentials email="" password="" onEmailChange={jest.fn()} onPasswordChange={jest.fn()} />;
  const fields = () => [screen.getByLabelText('Test account email'), screen.getByLabelText('Test account password')];

  it('keeps the light fields and the native cursor in light', async () => {
    await renderInScheme(ui, 'light');
    for (const field of fields()) {
      expect(field).toHaveStyle({ color: lightColors.textPrimary, borderColor: lightColors.border });
      expect(field.props.placeholderTextColor).toBe(lightColors.textSecondary);
      expect(field.props.cursorColor).toBeUndefined();
      expect(field.props.selectionHandleColor).toBeUndefined();
    }
  });

  it('draws paper text, a dark hairline and the dark cursor in dark', async () => {
    const result = await renderInScheme(ui, 'dark');
    for (const field of fields()) {
      expect(field).toHaveStyle({ color: '#FFFCE3', borderColor: '#2E2622' });
      expect(field.props.placeholderTextColor).toBe('#D9CFC2');
      expect(field.props.cursorColor).toBe('#FFFCE3');
      expect(field.props.selectionHandleColor).toBe('#FAB62A');
    }
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});

describe('SwipeTestCard', () => {
  const ui = <SwipeTestCard />;
  // The app's root gives the card its gesture root; here the test does.
  const wrapper = ({ children }: { children: ReactNode }) => (
    <GestureHandlerRootView>{children}</GestureHandlerRootView>
  );

  it('is the brand fill with its label on it in dark', async () => {
    const result = await renderInScheme(ui, 'dark', { wrapper });
    const card = hostNodes(result.toJSON() as HostTree).find((node) => styleOf(node).width === 200);
    expect(card && styleOf(card).backgroundColor).toBe('#FAB62A');
    expect(screen.getByText(/./)).toHaveStyle({ color: '#17120E' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui, { wrapper })).toEqual([]);
  });
});
