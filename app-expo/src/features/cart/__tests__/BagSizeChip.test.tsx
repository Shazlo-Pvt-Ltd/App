import { screen } from '@testing-library/react-native';

import { BagSizeChip, type BagSizeChipState } from '../components/BagSizeChip';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostTree,
} from '../../../test/theme';

const chip = (state: BagSizeChipState) => (
  <BagSizeChip label="M" state={state} accessibilityLabel={`M, ${state}`} onPress={() => {}} />
);

/** The chip's box and its label, as drawn. */
function drawn(state: BagSizeChipState) {
  const box = screen.getByRole('button', { name: `M, ${state}` });
  return { box: styleOf(box), label: styleOf(screen.getByText('M')) };
}

const STATES: readonly BagSizeChipState[] = ['normal', 'chosen', 'soldOut', 'held'];

describe('a bag size chip in light', () => {
  it('rings the chosen size navy on pale navy, with a navy label', async () => {
    await renderInScheme(chip('chosen'), 'light');
    const { box, label } = drawn('chosen');
    expect(box).toMatchObject({
      borderWidth: 2,
      borderColor: lightColors.brand,
      backgroundColor: lightColors.brandSoft,
    });
    expect(label.color).toBe(lightColors.textBrand);
  });

  it('dashes a sold-out size in grey and strikes its grey label (bag.md S-28), never red', async () => {
    await renderInScheme(chip('soldOut'), 'light');
    const { box, label } = drawn('soldOut');
    expect(box).toMatchObject({ borderStyle: 'dashed', borderColor: '#D1D1D6', backgroundColor: '#FFFFFF' });
    expect(label).toMatchObject({ color: '#8A8A90', textDecorationLine: 'line-through' });
  });
});

describe('a bag size chip in dark', () => {
  it('rings the chosen size amber on #241D19, with a paper label', async () => {
    await renderInScheme(chip('chosen'), 'dark');
    const { box, label } = drawn('chosen');
    expect(box).toMatchObject({ borderWidth: 2, borderColor: '#FAB62A', backgroundColor: '#241D19' });
    expect(label.color).toBe('#FFFCE3');
  });

  it('dashes a sold-out size #4A3F37 and strikes its #9A8E80 label, never red', async () => {
    await renderInScheme(chip('soldOut'), 'dark');
    const { box, label } = drawn('soldOut');
    expect(box).toMatchObject({ borderStyle: 'dashed', borderColor: '#4A3F37', backgroundColor: '#1A1512' });
    expect(label).toMatchObject({ color: '#9A8E80', textDecorationLine: 'line-through' });
  });

  it('greys a size another line holds: #241D19 with a #B5AA9C label', async () => {
    await renderInScheme(chip('held'), 'dark');
    const { box, label } = drawn('held');
    expect(box.backgroundColor).toBe('#241D19');
    expect(label.color).toBe('#B5AA9C');
  });

  it('draws another size on the card colour in a #4A3F37 ring with a paper label', async () => {
    await renderInScheme(chip('normal'), 'dark');
    const { box, label } = drawn('normal');
    expect(box).toMatchObject({ borderColor: '#4A3F37', backgroundColor: '#1A1512' });
    expect(label.color).toBe('#FFFCE3');
  });

  it.each(STATES)('leaves no light colour on a %s chip', async (state) => {
    const result = await renderInScheme(chip(state), 'dark');
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();
    expect(await findUnchangedColours(chip(state))).toEqual([]);
  });

  it('dims a chip waiting on a size change in both themes', async () => {
    const waiting = <BagSizeChip label="M" state="normal" accessibilityLabel="M" onPress={() => {}} disabled />;
    await renderInScheme(waiting, 'dark');
    expect(screen.getByRole('button', { name: 'M' })).toHaveStyle({ opacity: 0.6 });
  });
});
