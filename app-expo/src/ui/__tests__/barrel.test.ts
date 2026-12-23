// eslint-disable-next-line @typescript-eslint/no-require-imports
const barrel = require('../index') as Record<string, unknown>;

describe('the ui barrel', () => {
  it('does not export the palettes or the removed light aliases: components read colours through the theme', () => {
    const keys = Object.keys(barrel);

    ['lightColors', 'darkColors', 'palettes', 'lightWashes', 'darkWashes', 'washPalettes', 'colors', 'washes'].forEach(
      (name) => {
        expect(keys).not.toContain(name);
      },
    );
  });

  it('exports the theme, the tokens components need, and no deprecated aliases', () => {
    expect(Object.keys(barrel)).toEqual(
      expect.arrayContaining([
        'makeStyles',
        'useColors',
        'useWashes',
        'useScheme',
        'useAppearance',
        'AppThemeProvider',
        'radii',
        'spacing',
        'typography',
        'fontFamily',
        'MIN_TOUCH_TARGET_DP',
      ]),
    );
  });
});
