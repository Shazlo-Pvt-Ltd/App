import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Share, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { CLOSET, CLOSET_INVITE, CLOSET_INVITE_REVOKE, SHARE_CONFIG } from '../api/closet';
import { ClosetShareScreen } from '../screens/ClosetShareScreen';

beforeAll(() => {
  initI18n();
});

const member = (id: string, firstName: string, role: string) => ({ __typename: 'ClosetMember', id, firstName, role });
const closet = {
  __typename: 'Closet',
  id: 'c1',
  name: 'Diwali looks',
  itemCount: 0,
  members: [member('me', 'Riya', 'OWNER'), member('u2', 'Priya', 'EDITOR'), member('u3', 'Neha', 'VIEWER')],
  entries: [],
};

const answer = (meId: string): MockedResponse => ({
  request: { query: CLOSET, variables: { id: 'c1' } },
  result: { data: { me: { __typename: 'Me', id: meId }, closet } },
});
const config: MockedResponse = {
  request: { query: SHARE_CONFIG },
  result: { data: { publicConfig: { __typename: 'PublicConfig', webBaseUrl: 'https://www.shazlo.store' } } },
};
const invite = (role: string, result: MockedResponse['result']): MockedResponse => ({
  request: { query: CLOSET_INVITE, variables: { closetId: 'c1', role } },
  result,
});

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
  it('shows who is in it with their roles, the person first as "you"', async () => {
    await open([answer('me'), config]);
    expect(await screen.findByText('Riya (you)')).toBeTruthy();
    expect(screen.getByText('3 people')).toBeTruthy();
    expect(screen.getByText('Owner')).toBeTruthy();
    expect(screen.getByText('Editor')).toBeTruthy();
    expect(screen.getByText('Viewer')).toBeTruthy();
  });

  it('shares a new editor link through the phone menu, with the link Core made', async () => {
    await open([answer('me'), config, invite('EDITOR', { data: { closetInvite: 'tok123' } })]);
    expect(await screen.findByText('Shop together!')).toBeTruthy();
    expect(
      screen.getByText(
        'Anyone with this link can join Diwali looks and add and delete items. They see your first name.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Share invite link' })).toBeEnabled());
    await fireEvent.press(screen.getByRole('button', { name: 'Share invite link' }));
    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({
        message: 'Join my closet "Diwali looks" on Shazlo: https://www.shazlo.store/c/tok123',
      }),
    );
  });

  it('makes a view-only link when View is chosen', async () => {
    await open([answer('me'), config, invite('VIEWER', { data: { closetInvite: 'tokV' } })]);
    await fireEvent.press(await screen.findByRole('radio', { name: 'View' }));
    expect(screen.getByText(/see its items, but not add or delete anything/)).toBeTruthy();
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
    await fireEvent.press(await screen.findByRole('button', { name: 'Turn off invite links' }));
    expect(Alert.alert).toHaveBeenCalledWith('Turn off the invite links?', expect.any(String), expect.any(Array));
    answerAlert('Turn off');
    expect(await screen.findByText('Invite links turned off')).toBeTruthy();
  });

  it('offers an editor the link but not turning it off', async () => {
    await open([answer('u2'), config]);
    expect(await screen.findByRole('button', { name: 'Share invite link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off invite links' })).toBeNull();
  });

  it('shows a viewer the people only', async () => {
    await open([answer('u3'), config]);
    expect(await screen.findByText('Only the owner and editors can invite people.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share invite link' })).toBeNull();
    expect(screen.getByText('Neha (you)')).toBeTruthy();
  });
});
