// Any web page or message can hold a link that opens the app. This renders App.jsx with its own
// link table and navigator state; the screens and the native modules are stand-ins.
import React from 'react';
import { Linking, Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import App from '../App';

const mockState = { auth: { user: null } };

// Function declarations, because the jest.mock calls below run before the rest of this file.
function mockScreen(name) {
  return function Screen() {
    const { createElement } = require('react');
    return createElement(require('react-native').Text, null, name);
  };
}
// The real ones read the signed-in user like this, and crash when there is none.
function mockUserScreen(name) {
  return function Screen() {
    const { createElement } = require('react');
    const user = require('react-redux').useSelector(state => state.auth.user);
    return createElement(require('react-native').Text, null, `${name} of ${user.name}`);
  };
}

jest.mock('../src/screens/Home', () => mockUserScreen('Home'));
jest.mock('../src/screens/LikedScreen', () => mockUserScreen('Liked'));
jest.mock('../src/screens/Onboard', () => mockScreen('Sign in'));
jest.mock('../src/screens/GetStarted', () => mockScreen('Auth'));
jest.mock('../src/screens/SplashScreen', () => mockScreen('Splash'));
jest.mock('../src/tutorials/HomewithTutorial', () => mockUserScreen('Tutorial'));
jest.mock('react-native-webview', () => ({
  WebView: ({ source }) => require('react').createElement(require('react-native').Text, null, `Web page ${source.uri}`),
}));

// The native stack draws nothing in Jest. This one keeps the same routes and state.
jest.mock('@react-navigation/native-stack', () => {
  const { createElement, Fragment } = require('react');
  const { createNavigatorFactory, StackRouter, useNavigationBuilder } = require('@react-navigation/native');
  function Stack(props) {
    const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
    return createElement(NavigationContent, null, state.routes.map(route =>
      createElement(Fragment, { key: route.key }, descriptors[route.key].render())));
  }
  return { createNativeStackNavigator: createNavigatorFactory(Stack) };
});

jest.mock('../src/store', () => ({
  store: { getState: () => mockState, subscribe: () => () => {}, dispatch: () => {} },
  persistor: {},
}));
jest.mock('redux-persist/integration/react', () => {
  const { useEffect, useState } = require('react');
  return {
    // Like the real one, draws its children once the stored user is back.
    PersistGate: function PersistGate({ children }) {
      const [ready, setReady] = useState(false);
      useEffect(() => { setTimeout(() => setReady(true), 10); }, []);
      return ready ? children : null;
    },
  };
});
jest.mock('../src/NotificationService/notificationsetup', () => jest.fn());
jest.mock('../src/store/cartSlice', () => ({ incrementCart: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => 'true'),
  removeItem: jest.fn(async () => {}),
}));
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: listener => {
    listener({ isConnected: true, isInternetReachable: true });
    return () => {};
  },
}));
jest.mock('@tanstack/react-query', () => ({
  QueryClient: function QueryClient() {},
  QueryClientProvider: ({ children }) => children,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }) => children }));
jest.mock('react-native-edge-to-edge', () => ({ SystemBars: () => null }));
jest.mock('react-native-navigation-bar-color', () => jest.fn());
jest.mock('react-native-fbsdk-next', () => ({
  Settings: { initializeSDK() {}, setAdvertiserTrackingEnabled() {}, setAutoLogAppEventsEnabled() {} },
  AppEventsLogger: { logEvent() {} },
}));
jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: {} }));
jest.mock('@react-native-firebase/messaging', () => ({}));

let screen;
const wait = ms => act(async () => { jest.advanceTimersByTime(ms); });
const shown = () => screen.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

/** Starts the app from a link and waits out the splash screen. */
async function open(url, user) {
  mockState.auth.user = user;
  Linking.getInitialURL.mockResolvedValue(url);
  await act(async () => { screen = ReactTestRenderer.create(<App />); });
  await wait(100);
  await wait(3000);
}

const riya = { user_id: 'u1', name: 'Riya' };

beforeEach(() => jest.useFakeTimers());

afterEach(async () => {
  await act(async () => { screen.unmount(); });
  jest.useRealTimers();
});

test('a link opens the screen it names', async () => {
  await open('shazlo://open/auth', riya);
  expect(shown()).toContain('Auth');
});

test('no link opens a payment page filled in by whoever wrote the link', async () => {
  await open('shazlo://open/payment?razorpay_key_id=rzp_live_other&order_id=order_other&amount=4999', riya);
  expect(shown().join()).not.toContain('Web page');
  expect(shown()).toContain('Home of Riya');
});

test('an invite link opens the closet for someone signed in', async () => {
  await open('https://www.shazlo.store/closet/abc', riya);
  expect(shown()).toContain('Home of Riya');
});

test.each(['closet/abc', 'liked', 'product/abc', 'tutorial', ''])(
  'signed out, a link to "/%s" opens sign-in',
  async path => {
    await open(`https://www.shazlo.store/${path}`, null);
    expect(shown()).toEqual(['Sign in']);
  },
);

test('signed out, an invite link that arrives while the app is open leads to sign-in', async () => {
  await open(undefined, null);
  const [, receive] = Linking.addEventListener.mock.calls.filter(([type]) => type === 'url').pop();

  await act(async () => { receive({ url: 'https://www.shazlo.store/closet/abc' }); });
  await wait(100);

  expect(shown()).toEqual(['Sign in']);
});
