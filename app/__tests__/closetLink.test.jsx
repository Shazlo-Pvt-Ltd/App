// An invite link outlives its closet: the last member can delete it. The API then answers
// add-collab with an error, which is not a closet to put in the list.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import Closets from '../src/screens/Closets';

const mockRoute = { name: 'Closet', params: { id: 'the-link-closet' } };
const mockNavigation = { setParams: jest.fn() };
const mockUser = { user_id: 'u1', name: 'Riya' };

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
}));
jest.mock('react-redux', () => ({ useSelector: select => select({ auth: { user: mockUser } }) }));
jest.mock('react-native-linear-gradient', () => 'LinearGradient');
jest.mock('../src/components/NewCloset', () => () => null);
jest.mock('../src/components/LogoLoader', () => () => null);
jest.mock('../src/components/ClosetSheet', () => () => null);
jest.mock('../src/components/ClosetDets', () => () => null);

const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
const closet = { closet_id: 'the-link-closet', name: 'Goa trip', items: [] };

let screen;
const homeClosets = jest.fn();
const names = () => screen.root.findAllByType('Text').map(node => [node.props.children].flat().join(''));

async function followTheLink(reply) {
  global.fetch = jest.fn(async (url, options) =>
    options?.method === 'POST' ? reply : answer(200, []));
  await act(async () => {
    screen = ReactTestRenderer.create(<Closets setclosets={homeClosets} handleScreenChange={() => {}} />);
  });
}

// Fake timers: the card opens itself a moment later, which needs a real device.
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});
afterEach(async () => {
  await act(async () => { screen.unmount(); });
  jest.useRealTimers();
});

test('a link to a closet lists it', async () => {
  await followTheLink(answer(200, { ...closet, already_member: 'False' }));

  expect(names()).toContain('Goa trip');
  expect(homeClosets).toHaveBeenCalledTimes(1);
});

test.each([
  ['a closet that is gone', answer(400, { error: 'Not found' })],
  ['a server error', answer(500, { error: 'Something went wrong. Please try again.' })],
])('a link to %s adds nothing', async (_, reply) => {
  await followTheLink(reply);

  expect(names()).toContain('My Closets');
  expect(homeClosets).not.toHaveBeenCalled();
  expect(mockNavigation.setParams).toHaveBeenCalledWith({ id: undefined });
});
