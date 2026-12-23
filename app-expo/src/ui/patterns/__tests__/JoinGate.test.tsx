import { screen } from '@testing-library/react-native';

import {
  findLightOnlyColours,
  findUnchangedColours,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { JoinGate } from '../JoinGate';

const ui = (
  <JoinGate
    icon="bag"
    title="Your bag is waiting"
    body="Join to keep what you pick."
    joinLabel="Join Shazlo"
    signInLabel="I have an account"
    onJoin={jest.fn()}
    onSignIn={jest.fn()}
  />
);

/** The icon's circle: the parent of the hidden glyph, found as the first child of the centred column. */
const circle = (root: HostNode) => {
  const column = root.children?.[0];
  const ring = typeof column === 'object' && column !== null ? column.children?.[0] : undefined;
  if (typeof ring !== 'object' || ring === null) throw new Error('no circle');
  return ring;
};

describe('JoinGate in each theme', () => {
  it('draws the screen ink (#0E0B09), the icon circle #241D19, the title paper and the button amber', async () => {
    const result = await renderInScheme(ui, 'dark');
    const root = result.toJSON() as HostNode;
    expect(styleOf(root).backgroundColor).toBe('#0E0B09');
    expect(styleOf(circle(root)).backgroundColor).toBe('#241D19');
    expect(screen.getByRole('header', { name: 'Your bag is waiting' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Join to keep what you pick.')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByRole('button', { name: 'Join Shazlo' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });

  it('keeps the light screen white with the grey circle', async () => {
    const root = (await renderInScheme(ui, 'light')).toJSON() as HostNode;
    expect(styleOf(root).backgroundColor).toBe('#FFFFFF');
    expect(styleOf(circle(root)).backgroundColor).toBe('#F2F2F4');
  });
});
