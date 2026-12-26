import { isOlderVersion } from '../version';

describe('isOlderVersion', () => {
  it.each([
    ['3.9.9', '4.0.0'],
    ['4.0.0', '4.0.1'],
    ['4.0.9', '4.1.0'],
    // By number, not by letter: 10 comes after 9.
    ['4.9.0', '4.10.0'],
    ['9.0.0', '10.0.0'],
    ['4', '4.0.1'],
    ['4.0', '4.0.0.1'],
    [' 4.0.0 ', '4.0.1'],
  ])('%s is older than %s', (installed, minimum) => {
    expect(isOlderVersion(installed, minimum)).toBe(true);
    expect(isOlderVersion(minimum, installed)).toBe(false);
  });

  it.each([
    ['4.0.0', '4.0.0'],
    ['4', '4.0.0'],
    ['04.0.0', '4.0.0'],
  ])('%s and %s are the same version', (one, other) => {
    expect(isOlderVersion(one, other)).toBe(false);
    expect(isOlderVersion(other, one)).toBe(false);
  });

  it.each([
    '',
    'latest',
    '4.',
    '.4',
    '4..1',
    '4.0.0-beta',
    'v4.0.0',
    '-1.0.0',
    '4,0',
    '4.0.0.0.0',
    '99999999999999999999',
  ])('does not guess about %p', (text) => {
    expect(isOlderVersion('4.0.0', text)).toBeNull();
    expect(isOlderVersion(text, '4.0.0')).toBeNull();
  });
});
