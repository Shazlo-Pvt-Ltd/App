import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { CLOSETS } from '../api/closets';
import { CLOSET_INVITE_PREVIEW, CLOSET_JOIN } from '../api/join';
import { ClosetJoinScreen } from '../screens/ClosetJoinScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import {
  diffColours,
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';

let mockSession: { status: string; failure?: string } = { status: 'customer' };
jest.mock('../../../session/SessionProvider', () => ({ useSessionState: () => mockSession }));

beforeAll(() => {
  initI18n();
});

const TOKEN = 'AbC_12-xyz';
const invite = (overrides: object = {}) => ({
  __typename: 'ClosetInvitePreview',
  closetName: 'Diwali looks',
  itemCount: 8,
  previews: ['https://img.example/1.jpg'],
  inviterFirstName: 'Priya',
  memberCount: 3,
  role: 'EDITOR',
  ...overrides,
});
const preview = (answer: object | null): MockedResponse => ({
  request: { query: CLOSET_INVITE_PREVIEW, variables: { token: TOKEN } },
  result: { data: { closetInvitePreview: answer } },
});
const joinRefused = (code: string): MockedResponse => ({
  request: { query: CLOSET_JOIN, variables: { token: TOKEN } },
  result: { errors: [{ message: 'refused', extensions: { code, extra: {} } }] },
});
const closets: MockedResponse = {
  request: { query: CLOSETS },
  result: { data: { me: { __typename: 'Me', id: 'me' }, closets: [] } },
};

/** The avatar's letter is hidden from screen readers (the name is written beside it). */
const HIDDEN = { includeHiddenElements: true };

const handlers = { onJoined: jest.fn(), onJoin: jest.fn(), onClose: jest.fn(), onRetrySession: jest.fn() };
const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <ClosetJoinScreen token={TOKEN} {...handlers} />
    </MockedProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockSession = { status: 'customer' };
});

describe('Closet invite', () => {
  it('shows who invited, the closet, its items and people', async () => {
    await open([preview(invite())]);
    expect(await screen.findByText('Priya invited you!')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toBeTruthy();
    expect(screen.getByText('8 items · 3 people')).toBeTruthy();
    expect(
      screen.getByText(
        'Join to see the closet, add pieces you love and shop them together. Members see your first name.',
      ),
    ).toBeTruthy();
  });

  it("shows the inviter's face on the cover, and no row of members' faces by the items and people", async () => {
    await open([preview(invite())]);
    expect(await screen.findByText('Priya invited you!')).toBeTruthy();
    // The inviter's initial is the only face: Core lists no members before joining.
    expect(screen.getAllByText('P', HIDDEN)).toHaveLength(1);
    expect(screen.getByText('P', HIDDEN)).toHaveStyle({ fontSize: 17, color: lightColors.textOnBrand });
    const meta = screen.getByTestId('closet-join-meta');
    expect(meta).toHaveTextContent('8 items · 3 people');
    expect(meta).toHaveStyle({ textAlign: 'center', fontSize: 15, color: lightColors.textSecondary });
  });

  it('shows no face when the invite has no inviter name', async () => {
    await open([preview(invite({ inviterFirstName: null }))]);
    expect(await screen.findByText('You are invited!')).toBeTruthy();
    expect(screen.queryByText('P', HIDDEN)).toBeNull();
  });

  it('tells a viewer invite that they will not add pieces', async () => {
    await open([preview(invite({ role: 'VIEWER', itemCount: 1, memberCount: 1, inviterFirstName: null }))]);
    expect(await screen.findByText('You are invited!')).toBeTruthy();
    expect(screen.getByText('1 item · 1 person')).toBeTruthy();
    expect(
      screen.getByText('Join to see the closet and shop its pieces together. Members see your first name.'),
    ).toBeTruthy();
  });

  it('joins, then opens the closet', async () => {
    await open([
      preview(invite()),
      {
        request: { query: CLOSET_JOIN, variables: { token: TOKEN } },
        result: { data: { closetJoin: { __typename: 'Closet', id: 'c1', name: 'Diwali looks' } } },
      },
      closets,
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Join closet' }));
    await waitFor(() => expect(handlers.onJoined).toHaveBeenCalledWith('c1'));
  });

  it('sends a guest to join Shazlo first, without joining', async () => {
    mockSession = { status: 'guest' };
    await open([preview(invite())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Join Shazlo to join this closet' }));
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onJoined).not.toHaveBeenCalled();
  });

  it('starts a session that could not start again, instead of asking the person to join', async () => {
    mockSession = { status: 'error', failure: 'offline' };
    await open([preview(invite())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Join closet' }));
    expect(handlers.onRetrySession).toHaveBeenCalledTimes(1);
    expect(handlers.onJoin).not.toHaveBeenCalled();
    expect(screen.getByText('Could not reach Shazlo. Try again when you are back online.')).toBeTruthy();
  });

  it.each([
    ['not_found', 'This invite link has expired or was turned off. Ask for a new one.'],
    ['closet_full', 'This closet is full: it has 20 people already.'],
    ['closet_limit', 'You are in 50 closets already. Leave one to join this.'],
  ])('says why Core refused to join (%s)', async (code, message) => {
    await open([preview(invite()), joinRefused(code)]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Join closet' }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(handlers.onJoined).not.toHaveBeenCalled();
  });

  it('says a link that no longer works has expired or was turned off', async () => {
    await open([preview(null)]);
    expect(await screen.findByRole('header', { name: 'Link not working' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join closet' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Shazlo' }));
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it('closes on Not now', async () => {
    await open([preview(invite())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Not now' }));
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it('closes on the X', async () => {
    await open([preview(invite())]);
    expect(await screen.findByText('Priya invited you!')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onJoin).not.toHaveBeenCalled();
  });
});

/**
 * Renders `ui` in light, then in dark, each brought to the same state by `ready`, and returns both
 * trees. The dark render stays up for its own checks. Two passes rather than findUnchangedColours,
 * which takes its trees before the invite's answer comes.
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

describe('Closet invite in dark (S-27)', () => {
  const ui = (source: MockedResponse[] | HeldAnswers = [preview(invite()), joinRefused('closet_full')]) => (
    <MockedProvider {...answersFrom(source)} cache={createCache()}>
      <ClosetJoinScreen token={TOKEN} {...handlers} />
    </MockedProvider>
  );
  /** The invite, after a join Core refused: the toast shows. */
  const ready = async () => {
    await fireEvent.press(await screen.findByRole('button', { name: 'Join closet' }));
    await screen.findByText('This closet is full: it has 20 people already.');
  };

  it("rings the inviter's face in the screen colour, white in light", async () => {
    await renderInScheme(ui(), 'light');
    await ready();
    expect(screen.getByText('P', HIDDEN).parent).toHaveStyle({ borderColor: lightColors.background });
  });

  it('draws the page and the cover on ink, an amber face ringed in ink, and amber Join', async () => {
    const { lightTree, darkTree } = await lightThenDark(ui, ready);
    expect(styleOf(darkTree as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByTestId('closet-join-cover', HIDDEN)).toHaveStyle({ backgroundColor: '#0E0B09' });
    const initial = screen.getByText('P', HIDDEN);
    expect(initial).toHaveStyle({ color: '#17120E' });
    expect(initial.parent).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#0E0B09' });
    expect(screen.getByText('Priya invited you!')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByTestId('closet-join-meta')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText(/^Join to see the closet/)).toHaveStyle({ color: '#D9CFC2' });
    const join = screen.getByRole('button', { name: 'Join closet' });
    expect(join).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('Join closet')).toHaveStyle({ color: '#17120E' });
    expect(screen.getByText('Not now')).toHaveStyle({ color: '#FFFCE3' });
    const toast = screen.getByText('This closet is full: it has 20 people already.');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(toast.parent).toHaveStyle({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });

    expect(findLightOnlyColours(darkTree)).toEqual([]);
    expect(diffColours(lightTree, darkTree)).toEqual([]);
  });

  it('spins in amber while the invite loads', async () => {
    // The invite never arrives: every look at the screen here is at the loading one.
    const loading = () => ui(heldAnswers([preview(invite())]));
    const result = await renderInScheme(loading(), 'dark');
    expect(screen.getByTestId('closet-join-loading').props.color).toBe('#FAB62A');
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();
    expect(await findUnchangedColours(loading())).toEqual([]);
  });
});
