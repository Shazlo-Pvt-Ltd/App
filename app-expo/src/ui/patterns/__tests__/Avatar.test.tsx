import { isHiddenFromAccessibility, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import {
  darkColors,
  findLightOnlyColours,
  findUnchangedColours,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import type { ColorToken } from '../../tokens';
import { Avatar, AvatarStack } from '../Avatar';
import { initials } from '../initials';

const ALL = { includeHiddenElements: true };

describe('initials', () => {
  it('is the first name’s first letter, in capitals', () => {
    expect(initials('riya')).toBe('R');
    expect(initials('  priya ')).toBe('P');
  });

  it('is a question mark without a name', () => {
    expect(initials('')).toBe('?');
    expect(initials('   ')).toBe('?');
  });
});

describe('Avatar', () => {
  it('shows the initial and is skipped by screen readers unless it is labelled', async () => {
    await render(<Avatar name="neha" size={36} ringColor="card" />);
    expect(screen.queryByText('N')).toBeNull();
    expect(isHiddenFromAccessibility(screen.getByText('N', ALL))).toBe(true);
  });

  it('is an image named for screen readers when labelled', async () => {
    await render(<Avatar name="Neha" size={54} ringColor="card" accessibilityLabel="Neha" />);
    expect(screen.getByRole('image', { name: 'Neha' })).toBeTruthy();
  });

  it('uses the design’s initial size and ring for the size', async () => {
    await render(<Avatar name="Priya" size={54} ringColor="card" accessibilityLabel="Priya" />);
    expect(screen.getByText('P')).toHaveStyle({ fontSize: 17 });
    expect(screen.getByRole('image', { name: 'Priya' })).toHaveStyle({ width: 54, height: 54, borderWidth: 3 });
  });

  it('has no ring without a ring colour', async () => {
    await render(<Avatar name="Priya" size={56} accessibilityLabel="Priya" />);
    expect(screen.getByText('P')).toHaveStyle({ fontSize: 18 });
    expect(StyleSheet.flatten(screen.getByRole('image', { name: 'Priya' }).props.style)).not.toHaveProperty(
      'borderWidth',
    );
  });
});

describe('AvatarStack', () => {
  const NAMES = ['Riya', 'Priya', 'Neha', 'Ajay'];

  it('shows at most three faces, in order', async () => {
    await render(<AvatarStack names={NAMES} size={22} ringColor="card" />);
    expect(screen.getAllByText(/^[A-Z?]$/, ALL).map((letter) => letter.props.children)).toEqual(['R', 'P', 'N']);
  });

  it('shows fewer when asked', async () => {
    await render(<AvatarStack names={NAMES} size={22} ringColor="card" max={2} />);
    expect(screen.getAllByText(/^[A-Z?]$/, ALL)).toHaveLength(2);
  });

  it('overlaps the faces by the design’s step for the size', async () => {
    await render(<AvatarStack names={NAMES} size={26} ringColor="surface" />);
    const [first, second] = screen.getAllByText(/^[A-Z?]$/, ALL).map((letter) => letter.parent);
    // 26 circles that start 18 apart overlap by 8.
    expect(first).not.toHaveStyle({ marginLeft: -8 });
    expect(second).toHaveStyle({ marginLeft: -8, borderWidth: 1.5 });
  });

  it('is one labelled image whose faces screen readers skip, when the caller labels it', async () => {
    await render(
      <AvatarStack names={NAMES} size={22} ringColor="card" accessibilityLabel="Riya, Priya and 2 others" />,
    );
    expect(screen.getByRole('image', { name: 'Riya, Priya and 2 others' })).toBeTruthy();
    expect(screen.queryByText('R')).toBeNull();
    for (const letter of screen.getAllByText(/^[A-Z?]$/, ALL)) {
      expect(isHiddenFromAccessibility(letter)).toBe(true);
    }
  });

  it('is skipped by screen readers as a whole when it is not labelled', async () => {
    await render(<AvatarStack names={NAMES} size={22} ringColor="card" />);
    expect(screen.queryByRole('image')).toBeNull();
    expect(screen.queryByText('R')).toBeNull();
  });
});

describe('Avatar in dark', () => {
  it('fills the circle amber with an ink initial', async () => {
    const ui = <Avatar name="Priya" size={36} accessibilityLabel="Priya" />;
    const result = await renderInScheme(ui, 'dark');
    expect(screen.getByRole('image', { name: 'Priya' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('P')).toHaveStyle({ color: '#17120E' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });

  // The ring is the colour of what the face sits on: the screen, a sheet or the members row.
  it.each([
    ['background', '#0E0B09'],
    ['card', '#1A1512'],
    ['surface', '#241D19'],
  ] as [ColorToken, string][])('draws a %s ring as %s', async (ringColor, ring) => {
    const ui = <AvatarStack names={['Riya', 'Priya']} size={26} ringColor={ringColor} />;
    const result = await renderInScheme(ui, 'dark');
    expect(ring).toBe(darkColors[ringColor]);
    for (const letter of screen.getAllByText(/^[A-Z]$/, ALL)) {
      expect(letter.parent).toHaveStyle({ borderColor: ring, backgroundColor: '#FAB62A' });
    }
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
