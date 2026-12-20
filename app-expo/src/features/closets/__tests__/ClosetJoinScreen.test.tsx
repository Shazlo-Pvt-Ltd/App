import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { CLOSETS } from '../api/closets';
import { CLOSET_INVITE_PREVIEW, CLOSET_JOIN } from '../api/join';
import { ClosetJoinScreen } from '../screens/ClosetJoinScreen';

let mockSession: { status: string } = { status: 'customer' };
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

const handlers = { onJoined: jest.fn(), onJoin: jest.fn(), onClose: jest.fn() };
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
});
