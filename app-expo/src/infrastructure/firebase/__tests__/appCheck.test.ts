/** How App Check is set up: each platform needs its own provider, or the app fails at start on it. */
const mockConfigure = jest.fn();

jest.mock('@react-native-firebase/app-check', () => ({
  initializeAppCheck: () => ({}),
  ReactNativeFirebaseAppCheckProvider: class {
    configure(options: unknown) {
      mockConfigure(options);
    }
  },
}));

/** A fresh copy of the module each time: it starts App Check once. */
function start(appCheckProvider: 'debug' | 'playIntegrity') {
  jest.isolateModules(() => {
    const { initFirebase } = jest.requireActual<typeof import('../firebase')>('../firebase');
    initFirebase({ appCheckProvider });
  });
}

beforeEach(() => mockConfigure.mockClear());

it('gives Android and iOS each their provider in a release build', () => {
  start('playIntegrity');
  expect(mockConfigure).toHaveBeenCalledWith({
    android: { provider: 'playIntegrity' },
    apple: { provider: 'appAttestWithDeviceCheckFallback' },
  });
});

it('uses the debug provider on both in a development build', () => {
  start('debug');
  expect(mockConfigure).toHaveBeenCalledWith({ android: { provider: 'debug' }, apple: { provider: 'debug' } });
});
