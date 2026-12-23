import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { findLightOnlyColours, findUnchangedColours, renderInScheme, type HostTree } from '../../../test/theme';
import type { CardSizeChart } from '../productDisplay';
import { SizeGuideFace } from '../SizeGuideFace';

beforeAll(() => {
  initI18n();
});

const jeansChart: CardSizeChart = {
  sizeGroup: 'bottoms',
  unit: 'cm',
  columns: ['waist', 'hip', 'inseam', 'length'],
  rows: [
    { size: 'XS', values: [64, 88, 76, 100] },
    { size: 'S', values: [68.25, 92, null, 101] },
  ],
  photoUrl: null,
};

const onFace = jest.fn();

beforeEach(() => {
  onFace.mockClear();
});

const open = (chart: Partial<CardSizeChart> = {}) =>
  render(<SizeGuideFace title="Mid Rise Barrel Jeans" sizeChart={{ ...jeansChart, ...chart }} onFace={onFace} />);

/** The header row is read through each row's own label, so screen readers skip it. */
const hidden = { includeHiddenElements: true } as const;

describe('SizeGuideFace', () => {
  it("shows the title, the piece and Core's unit", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Size guide' })).toBeTruthy();
    expect(screen.getByText('Mid Rise Barrel Jeans · in cm')).toBeTruthy();
  });

  it("names Core's columns, and capitalises one the app has no name for", async () => {
    await open({ columns: ['waist', 'hip', 'thigh', 'front_rise'], rows: [{ size: 'M', values: [72, 96, 58, 28] }] });
    for (const label of ['Size', 'Waist', 'Hip', 'Thigh', 'Front rise']) {
      expect(screen.getByText(label, hidden)).toBeTruthy();
    }
    expect(screen.queryByText('waist', hidden)).toBeNull();
    expect(screen.getByLabelText('Size M: Waist 72 cm, Hip 96 cm, Thigh 58 cm, Front rise 28 cm')).toBeTruthy();
  });

  it('names every column a size group can have', async () => {
    await open({
      columns: ['chest', 'shoulder', 'sleeve', 'bust', 'length', 'inseam'],
      rows: [{ size: 'L', values: [104, 46, 63, 98, 70, 78] }],
    });
    for (const label of ['Chest', 'Shoulder', 'Sleeve', 'Bust', 'Length', 'Inseam']) {
      expect(screen.getByText(label, hidden)).toBeTruthy();
    }
  });

  it('shows a row per size, a dash where the brand left a value blank, and one decimal at most', async () => {
    await open();
    expect(screen.getByText('XS')).toBeTruthy();
    expect(screen.getByText('64')).toBeTruthy();
    expect(screen.getByText('68.3')).toBeTruthy();
    expect(screen.getByText('–')).toBeTruthy();
    expect(screen.getByLabelText('Size S: Waist 68.3 cm, Hip 92 cm, Inseam not given, Length 101 cm')).toBeTruthy();
  });

  it('writes the measuring note for the size group, never the design\'s "Sample numbers"', async () => {
    const notes: [string, string][] = [
      ['bottoms', 'Lay a pair you own flat and measure it the same way.'],
      ['tops', 'Lay a top you own flat and measure it the same way.'],
      ['jackets', 'Lay a top you own flat and measure it the same way.'],
      ['dresses', 'Lay a dress you own flat and measure it the same way.'],
      ['sarees', 'Measure a piece you own that fits you well, laid flat.'],
    ];
    for (const [sizeGroup, note] of notes) {
      await open({ sizeGroup });
      expect(screen.getByText(note)).toBeTruthy();
      expect(screen.queryByText(/Sample numbers/)).toBeNull();
    }
  });

  it("shows the brand's photo when Core has one, and no box without it", async () => {
    await open();
    expect(screen.queryByTestId('size-guide-photo', hidden)).toBeNull();
    await open({ photoUrl: 'https://img.example/chart.jpg' });
    expect(screen.getByTestId('size-guide-photo', hidden)).toBeTruthy();
  });

  it('turns back to the front on Close', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onFace).toHaveBeenCalledWith('front');
  });
});

describe('SizeGuideFace in dark', () => {
  const ui = (
    <SizeGuideFace
      title="Mid Rise Barrel Jeans"
      sizeChart={{ ...jeansChart, photoUrl: 'https://img.example/chart.jpg' }}
      onFace={onFace}
    />
  );

  it('draws the card #1A1512, the photo box #241D19 with a #2E2622 line, the header #B5AA9C, values paper', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(screen.getByTestId('size-guide-photo', hidden)).toHaveStyle({
      backgroundColor: '#241D19',
      borderColor: '#2E2622',
    });
    expect(screen.getByText('Size', hidden)).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Waist', hidden)).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('XS')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('64')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('header', { name: 'Size guide' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Mid Rise Barrel Jeans · in cm')).toHaveStyle({ color: '#D9CFC2' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });

  it('keeps the photo box white in light', async () => {
    await renderInScheme(ui, 'light');
    expect(screen.getByTestId('size-guide-photo', hidden)).toHaveStyle({ backgroundColor: '#FFFFFF' });
  });
});
