/**
 * @format
 */

import { AppRegistry, LogBox } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { USING_TEST_API } from './src/config/api';

// Device tests run a debug build against the test API. Debug builds show
// warnings as toasts over the tab bar, where they would catch the taps the
// tests make; the warnings still go to the Metro log.
if (USING_TEST_API) {
  LogBox.ignoreAllLogs();
}

AppRegistry.registerComponent(appName, () => App);
