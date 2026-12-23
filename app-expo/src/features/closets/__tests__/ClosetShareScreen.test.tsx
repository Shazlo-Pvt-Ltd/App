import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, Share, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { fontFamily } from '../../../ui';
import { CLOSET, CLOSET_INVITE, CLOSET_INVITE_REVOKE, SHARE_CONFIG } from '../api/closet';
import { ClosetShareScreen } from '../screens/ClosetShareScreen';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';

beforeAll(() => {
  initI18n();
});

/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };
/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);

const member = (id: string, firstName: string, role: string) => ({ __typename: 'ClosetMember', id, firstName, role });
const closetNamed = (name: string) => ({
  __typename: 'Closet',
  id: 'c1',
  name,
  itemCount: 0,
  members: [member('me', 'Riya', 'OWNER'), member('u2', 'Priya', 'EDITOR'), member('u3', 'Neha', 'VIEWER')],
  entries: [],
});

const answer = (meId: string, name = 'Diwali looks'): MockedResponse => ({
  request: { query: CLOSET, variables: { id: 'c1' } },
  result: { data: { me: { __typename: 'Me', id: meId }, closet: closetNamed(name) } },
});
const config: MockedResponse = {
  request: { query: SHARE_CONFIG },
  result: { data: { publicConfig: { __typename: 'PublicConfig', webBaseUrl: 'https://www.shazlo.store' } } },
};
const invite = (role: string, result: MockedResponse['result']): MockedResponse => ({
  request: { query: CLOSET_INVITE, variables: { closetId: 'c1', role } },
  result,
});

const EDIT_BODY =
  'Anyone with this link can join Diwali looks, see its items and add their own. They see your first name.';
const VIEW_BODY =
  'Anyone with this link can join Diwali looks and see its items, but not add or delete anything. They see your first name.';

const onBack = jest.fn();
const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <ClosetShareScreen closetId="c1" onBack={onBack} />
    </MockedProvider>,
  );

function answerAlert(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  buttons.find((button) => button.text === text)?.onPress?.();
}

let share: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
});

describe('Share closet', () => {
  it('heads the page "Share closet" with a back button', async () => {
    await open([answer('me'), config]);
    expect(screen.getByRole('header', { name: 'Share closet' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('shows who is in it, the person with a separate grey "(you)"', async () => {
    await open([answer('me'), config]);
    expect(await screen.findByText('3 people')).toBeTruthy();
    expect(screen.getByText('Riya')).toBeTruthy();
    expect(screen.getByText('(you)')).toHaveStyle({ color: lightColors.textTertiary, fontSize: 16 });
    expect(screen.queryByText('Riya (you)')).toBeNull();
    expect(screen.getByText('Priya')).toHaveStyle({ color: lightColors.textPrimary, fontSize: 16 });
    // Screen readers hear each person as one item, with their role.
    expect(screen.getByLabelText('Riya (you), Owner')).toBeTruthy();
    expect(screen.getByLabelText('Priya, Editor')).toBeTruthy();
    expect(screen.getByLabelText('Neha, Viewer')).toBeTruthy();
  });

  it('marks each role with its pill: owner in the brand tint, editor grey, viewer gold with an eye', async () => {
    await open([answer('me'), config]);
    const owner = await screen.findByTestId('closet-share-role-me');
    expect(owner).toHaveStyle({ backgroundColor: lightColors.brandSoft });
    expect(within(owner).getByText('Owner')).toHaveStyle({ color: lightColors.textBrand });
    const editor = screen.getByTestId('closet-share-role-u2');
    expect(editor).toHaveStyle({ backgroundColor: lightColors.surface });
    expect(within(editor).getByText('Editor')).toHaveStyle({ color: lightColors.textPrimary });
    const viewer = screen.getByTestId('closet-share-role-u3');
    expect(viewer).toHaveStyle({ backgroundColor: lightColors.viewerPill });
    expect(within(viewer).getByText('Viewer')).toHaveStyle({ color: lightColors.viewerText });
    expect(within(viewer).getByText(glyph(Ionicons.glyphMap['eye-outline']), HIDDEN)).toBeTruthy();
    expect(within(owner).queryByText(glyph(Ionicons.glyphMap['eye-outline']), HIDDEN)).toBeNull();
  });

  it('says what an editor link allows, with the closet name in bold', async () => {
    await open([answer('me'), config]);
    expect(await screen.findByRole('header', { name: 'Shop together!' })).toBeTruthy();
    expect(screen.getByText(EDIT_BODY)).toHaveStyle({ color: lightColors.textSecondary, fontSize: 15, lineHeight: 21 });
    expect(screen.getByText('Diwali looks')).toHaveStyle({ fontFamily: fontFamily.bold });
  });

  it('keeps a closet name that looks like markup as plain text', async () => {
    await open([answer('me', 'Hers </b>and<b> mine'), config]);
    expect(await screen.findByText('Hers </b>and<b> mine')).toHaveStyle({ fontFamily: fontFamily.bold });
  });

  it('shares a new editor link through the phone menu, with the link Core made', async () => {
    await open([answer('me'), config, invite('EDITOR', { data: { closetInvite: 'tok123' } })]);
    expect(await screen.findByRole('radio', { name: 'Edit' })).toHaveProp('accessibilityState', {
      checked: true,
      disabled: false,
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Share invite link' })).toBeEnabled());
    // The kit's send arrow, 18, before the label.
    expect(screen.getByText(glyph(Feather.glyphMap.send), HIDDEN)).toHaveStyle({ fontSize: 18 });
    await fireEvent.press(screen.getByRole('button', { name: 'Share invite link' }));
    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({
        message: 'Join my closet "Diwali looks" on Shazlo: https://www.shazlo.store/c/tok123',
      }),
    );
  });

  it('makes a view-only link when View is chosen, and says what it allows', async () => {
    await open([answer('me'), config, invite('VIEWER', { data: { closetInvite: 'tokV' } })]);
    expect(await screen.findByText('People who join can')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'View' }));
    expect(screen.getByRole('radio', { name: 'View' })).toHaveProp('accessibilityState', {
      checked: true,
      disabled: false,
    });
    expect(screen.getByText(VIEW_BODY)).toBeTruthy();
    expect(screen.queryByText(EDIT_BODY)).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Share invite link' })).toBeEnabled());
    await fireEvent.press(screen.getByRole('button', { name: 'Share invite link' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: expect.stringContaining('/c/tokV') }));
  });

  it('says when the closet already has 10 live links', async () => {
    await open([
      answer('me'),
      config,
      invite('EDITOR', { errors: [{ message: 'refused', extensions: { code: 'too_many_invites', extra: {} } }] }),
    ]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Share invite link' })).toBeEnabled());
    await fireEvent.press(screen.getByRole('button', { name: 'Share invite link' }));
    expect(
      await screen.findByText('This closet already has 10 live links. The owner can turn them off to make a new one.'),
    ).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
  });

  it('lets the owner turn off the links after asking', async () => {
    await open([
      answer('me'),
      config,
      {
        request: { query: CLOSET_INVITE_REVOKE, variables: { closetId: 'c1' } },
        result: { data: { closetInviteRevoke: true } },
      },
    ]);
    expect(await screen.findByText('Turn off invite links')).toHaveStyle({
      color: lightColors.danger,
      fontFamily: fontFamily.semibold,
      fontSize: 15,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Turn off invite links' }));
    expect(Alert.alert).toHaveBeenCalledWith('Turn off the invite links?', expect.any(String), expect.any(Array));
    answerAlert('Turn off');
    expect(await screen.findByText('Invite links turned off')).toBeTruthy();
  });

  it('offers an editor the link but not turning it off', async () => {
    await open([answer('u2'), config]);
    expect(await screen.findByRole('button', { name: 'Share invite link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off invite links' })).toBeNull();
    expect(screen.getByLabelText('Priya (you), Editor')).toBeTruthy();
  });

  it('shows a viewer the people only', async () => {
    await open([answer('u3'), config]);
    expect(await screen.findByText('Only the owner and editors can invite people.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share invite link' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Edit' })).toBeNull();
    expect(screen.getByText('Neha')).toBeTruthy();
    expect(screen.getByText('(you)')).toBeTruthy();
    expect(screen.getByLabelText('Neha (you), Viewer')).toBeTruthy();
  });
});

/**
 * Renders `ui` in light, then in dark, each brought to the same state by `ready`, and returns both
 * trees. The dark render stays up for its own checks. Two passes rather than findUnchangedColours,
 * which takes its trees before the closet's answer comes.
 */
async function lightThenDark(ui: () => ReactElement, ready: () => Promise<unknown>) {
  const light = await renderInScheme(ui(), 'light');
  await ready();
  const lightTree = light.toJSON() as HostTree;
  await light.unmount();
  const dark = await renderInScheme(ui(), 'dark');
  await ready();
  return { lightTree, darkTree: dark.toJSON() as HostTree };
}

describe('Share closet in dark (S-26)', () => {
  const revoke: MockedResponse = {
    request: { query: CLOSET_INVITE_REVOKE, variables: { closetId: 'c1' } },
    result: { data: { closetInviteRevoke: true } },
  };
  const ui = () => (
    <MockedProvider mocks={[answer('me'), config, revoke]} cache={createCache()}>
      <ClosetShareScreen closetId="c1" onBack={onBack} />
    </MockedProvider>
  );
  /** The owner's page, its links just turned off: the toast shows. */
  const ready = async () => {
    await fireEvent.press(await screen.findByRole('button', { name: 'Turn off invite links' }));
    answerAlert('Turn off');
    await screen.findByText('Invite links turned off');
  };

  it('rings the faces in the screen colour, white in light, and keeps the toast text white', async () => {
    await renderInScheme(ui(), 'light');
    await ready();
    expect(screen.getAllByText('P', HIDDEN)[0]?.parent).toHaveStyle({ borderColor: lightColors.background });
    expect(screen.getByText('Invite links turned off')).toHaveStyle({ color: lightColors.toastText });
  });

  it('draws the page and the cover on ink, amber faces ringed in ink, and #241D19 pills', async () => {
    const { lightTree, darkTree } = await lightThenDark(ui, ready);
    expect(styleOf(darkTree as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByTestId('closet-share-cover', HIDDEN)).toHaveStyle({ backgroundColor: '#0E0B09' });
    expect(screen.getByRole('header', { name: 'Shop together!' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(EDIT_BODY)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText(/^Opens your phone/)).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Priya')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('(you)')).toHaveStyle({ color: '#B5AA9C' });
    const face = screen.getAllByText('P', HIDDEN)[0];
    expect(face?.parent).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#0E0B09' });
    expect(face).toHaveStyle({ color: '#17120E' });
    for (const id of ['me', 'u2', 'u3'])
      expect(screen.getByTestId(`closet-share-role-${id}`)).toHaveStyle({ backgroundColor: '#241D19' });
    expect(within(screen.getByTestId('closet-share-role-me')).getByText('Owner')).toHaveStyle({ color: '#FFFCE3' });
    expect(within(screen.getByTestId('closet-share-role-u2')).getByText('Editor')).toHaveStyle({ color: '#FFFCE3' });
    const lines = screen.container.queryAll((node) => node.type === 'View' && styleOf(node).height === 1);
    expect(lines.length).toBe(3);
    lines.forEach((line) => expect(line).toHaveStyle({ backgroundColor: '#2E2622' }));
    expect(screen.getByText('Turn off invite links')).toHaveStyle({ color: '#FFB08A' });
    const toast = screen.getByText('Invite links turned off');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(toast.parent).toHaveStyle({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });

    expect(findLightOnlyColours(darkTree)).toEqual([]);
    expect(diffColours(lightTree, darkTree)).toEqual([]);
  });
});
