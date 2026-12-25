// What a release build must not do: send anything over plain http, or write a password or token to
// the device log.
const { readdirSync, readFileSync } = require('fs');
const { join } = require('path');

const manifest = kind => readFileSync(join(__dirname, `../android/app/src/${kind}/AndroidManifest.xml`), 'utf8');

test('a release build sends nothing over plain http', () => {
  expect(manifest('main')).toContain('android:usesCleartextTraffic="false"');
});

// Metro and the test API of the device tests are plain http. Without tools:replace the two
// manifests disagree and the build stops.
test('a debug build still can', () => {
  expect(manifest('debug')).toContain('android:usesCleartextTraffic="true"');
  expect(manifest('debug')).toContain('tools:replace="android:usesCleartextTraffic"');
});

const source = join(__dirname, '../src');
const calls = readdirSync(source, { recursive: true })
  .filter(name => /\.(jsx?|tsx?)$/.test(name))
  .flatMap(name =>
    readFileSync(join(source, name), 'utf8')
      .split('\n')
      .filter(line => /console\.\w+\(/.test(line) && !/^\s*\/\//.test(line))
      .map(line => `${name}: ${line.trim()}`),
  );

test('no password or token is written to the log', () => {
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter(call => /console\.\w+\(.*\b(password|idToken|userInfo|fcmToken|newToken)\b/.test(call))).toEqual([]);
});

// The account, its closets and its bag hold names, email addresses, phone numbers and the user id,
// which the legacy API treats as proof of who is calling.
test('the account and what belongs to it are not written to the log', () => {
  const personal = /console\.\w+\(\s*(user|userdata|userInfo|cartItems|address)\b|Closets\.jsx: console\.\w+\(returneddata\b/;
  expect(calls.filter(call => personal.test(call))).toEqual([]);
});

// On the sign-in screens `data` is the request, with the password in it.
test('the sign-in screens do not log what they send', () => {
  expect(calls.filter(call => /(GetStarted|AuthScreenProfile)\.jsx: console\.\w+\(data\b/.test(call))).toEqual([]);
});
