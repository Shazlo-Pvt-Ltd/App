import { render, screen } from '@testing-library/react-native';
import { View } from 'react-native';

import { renderInScheme, styleOf } from '../../../test/theme';
import type { ThemeColors } from '../../tokens';
import { makeStyles } from '../makeStyles';

const build = jest.fn((c: ThemeColors) => ({
  box: { backgroundColor: c.card, position: 'absolute' as const, flexDirection: 'row' as const },
  label: { color: c.textPrimary },
}));
const useStyles = makeStyles(build);

const seen: object[] = [];

function Box() {
  const styles = useStyles();
  seen.push(styles);
  return <View testID="box" style={styles.box} />;
}

beforeEach(() => {
  seen.length = 0;
});

/**
 * Type check only: literal style values ('absolute', 'row') stay literal without `as const`, so the sheet
 * fits a View's style prop.
 */
const useTyped = makeStyles((c) => ({ v: { position: 'absolute', flexDirection: 'row', backgroundColor: c.card } }));
export function Typed() {
  return <View style={useTyped().v} />;
}

describe('makeStyles', () => {
  it('builds both sheets once, when it is defined, and never on render', async () => {
    expect(build).toHaveBeenCalledTimes(2);
    const { rerender } = await render(<Box />);
    await rerender(<Box />);
    await rerender(<Box />);

    expect(build).toHaveBeenCalledTimes(2);
  });

  it('gives the light sheet outside any provider', async () => {
    await render(<Box />);

    expect(styleOf(screen.getByTestId('box'))).toEqual({
      backgroundColor: '#FFFFFF',
      position: 'absolute',
      flexDirection: 'row',
    });
  });

  it('gives the dark sheet in dark', async () => {
    await renderInScheme(<Box />, 'dark');

    expect(styleOf(screen.getByTestId('box')).backgroundColor).toBe('#1A1512');
  });

  it('returns the same object on every render of a scheme', async () => {
    const { rerender } = await renderInScheme(<Box />, 'dark');
    await rerender(<Box />);

    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[1]).toBe(seen[0]);
  });
});
