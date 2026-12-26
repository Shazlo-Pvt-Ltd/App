/** The passwords of the upload key stay out of the repository (Shazlo-Pvt-Ltd/App#167). */
const fs = require('fs');
const path = require('path');

const android = name => fs.readFileSync(path.join(__dirname, '../android', name), 'utf8');

test('no signing password is committed', () => {
  expect(android('gradle.properties')).not.toMatch(/PASSWORD\s*[=:]/i);
  // 'android' is the password of the public debug key every React Native app has.
  const written = [...android('app/build.gradle').matchAll(/(?:store|key)Password\s+(['"].*['"])/g)];
  expect(written.map(match => match[1])).toEqual(["'android'", "'android'"]);
});

test('the release build takes its key from release-signing.gradle', () => {
  expect(android('app/build.gradle')).toContain('apply from: "release-signing.gradle"');
});
