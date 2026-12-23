import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';

import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';
import { RangeSlider } from '../RangeSlider';
import { clampPair, offsetOf, snapToStep, valueAt } from '../rangeSliderMath';

describe('rangeSliderMath', () => {
  describe('valueAt', () => {
    it('snaps a place on the track to the nearest step', () => {
      // 336 wide from 0 to 10,000: each dp is about ₹30.
      expect(valueAt(0, 336, 0, 10_000, 100)).toBe(0);
      expect(valueAt(16.8, 336, 0, 10_000, 100)).toBe(500);
      expect(valueAt(20, 336, 0, 10_000, 100)).toBe(600);
      expect(valueAt(168, 336, 0, 10_000, 100)).toBe(5000);
      expect(valueAt(336, 336, 0, 10_000, 100)).toBe(10_000);
    });

    it('counts the steps from min', () => {
      expect(valueAt(50, 100, 250, 1250, 100)).toBe(750);
      expect(valueAt(52, 100, 250, 1250, 100)).toBe(750);
      expect(valueAt(56, 100, 250, 1250, 100)).toBe(850);
    });

    it('clamps a place off either end of the track to the bounds', () => {
      expect(valueAt(-40, 336, 200, 9000, 100)).toBe(200);
      expect(valueAt(400, 336, 200, 9000, 100)).toBe(9000);
    });

    it('reaches max even when the range is not a whole number of steps', () => {
      expect(valueAt(100, 100, 0, 1050, 100)).toBe(1050);
      expect(valueAt(99, 100, 0, 1050, 100)).toBe(1050);
      expect(valueAt(95, 100, 0, 1050, 100)).toBe(1000);
    });

    it('gives min for an unmeasured track or an empty range', () => {
      expect(valueAt(10, 0, 500, 900, 100)).toBe(500);
      expect(valueAt(10, 336, 500, 500, 100)).toBe(500);
    });
  });

  describe('offsetOf', () => {
    it('places a value along the track, from 0 at min to the width at max', () => {
      expect(offsetOf(0, 336, 0, 10_000)).toBe(0);
      expect(offsetOf(5000, 336, 0, 10_000)).toBe(168);
      expect(offsetOf(10_000, 336, 0, 10_000)).toBe(336);
      expect(offsetOf(750, 100, 250, 1250)).toBe(50);
    });

    it('keeps a value outside the bounds on the track', () => {
      expect(offsetOf(-100, 336, 0, 10_000)).toBe(0);
      expect(offsetOf(20_000, 336, 0, 10_000)).toBe(336);
    });

    it('puts everything at the start of an unmeasured track or an empty range', () => {
      expect(offsetOf(500, 0, 0, 1000)).toBe(0);
      expect(offsetOf(500, 336, 500, 500)).toBe(0);
    });

    it('is the inverse of valueAt on the steps', () => {
      for (const value of [0, 100, 2500, 9900, 10_000]) {
        expect(valueAt(offsetOf(value, 336, 0, 10_000), 336, 0, 10_000, 100)).toBe(value);
      }
    });
  });

  describe('snapToStep', () => {
    it('snaps to the grid from min and keeps to the bounds', () => {
      expect(snapToStep(649, 0, 10_000, 100)).toBe(600);
      expect(snapToStep(651, 0, 10_000, 100)).toBe(700);
      expect(snapToStep(-5, 0, 10_000, 100)).toBe(0);
      expect(snapToStep(12_000, 0, 10_000, 100)).toBe(10_000);
    });

    it('leaves a value unsnapped without a step', () => {
      expect(snapToStep(649, 0, 10_000, 0)).toBe(649);
    });
  });

  describe('clampPair', () => {
    it('keeps an ordered pair, snapped to the step', () => {
      expect(clampPair(520, 2980, 0, 10_000, 100)).toEqual({ low: 500, high: 3000 });
    });

    it('keeps both values inside the bounds', () => {
      expect(clampPair(-300, 12_000, 0, 10_000, 100)).toEqual({ low: 0, high: 10_000 });
    });

    it('never lets low pass high: the low value stops at the high one', () => {
      expect(clampPair(4000, 3000, 0, 10_000, 100)).toEqual({ low: 3000, high: 3000 });
    });

    it('stops the high value at the low one when the high one moved', () => {
      expect(clampPair(4000, 3000, 0, 10_000, 100, 'high')).toEqual({ low: 4000, high: 4000 });
    });
  });
});

const SLIDER_WIDTH = 358;
const TRACK_WIDTH = 336;

const rupees = (value: number) => `₹${value.toLocaleString('en-IN')}`;

interface HarnessProps {
  initialLow?: number;
  initialHigh?: number;
  min?: number;
  max?: number;
  onChange?: (low: number, high: number) => void;
  onChangeEnd?: (low: number, high: number) => void;
}

/** A parent that keeps the values the slider reports, as S-16 does. */
function Harness({
  initialLow = 500,
  initialHigh = 3000,
  min = 0,
  max = 10_000,
  onChange = () => undefined,
  onChangeEnd,
}: HarnessProps) {
  const [range, setRange] = useState({ low: initialLow, high: initialHigh });
  return (
    <GestureHandlerRootView>
      <RangeSlider
        min={min}
        max={max}
        step={100}
        low={range.low}
        high={range.high}
        onChange={(low, high) => {
          onChange(low, high);
          setRange({ low, high });
        }}
        onChangeEnd={onChangeEnd}
        lowLabel="Minimum price"
        highLabel="Maximum price"
        formatValue={rupees}
        testID="price"
      />
    </GestureHandlerRootView>
  );
}

const lowThumb = () => screen.getByRole('adjustable', { name: 'Minimum price' });
const highThumb = () => screen.getByRole('adjustable', { name: 'Maximum price' });

/** Lays the slider out at the content width of a 390 screen. */
async function measure() {
  await fireEvent(screen.getByTestId('price'), 'layout', {
    nativeEvent: { layout: { x: 16, y: 0, width: SLIDER_WIDTH, height: 44 } },
  });
}

const step = (thumb: ReturnType<typeof lowThumb>, actionName: 'increment' | 'decrement') =>
  fireEvent(thumb, 'accessibilityAction', { nativeEvent: { actionName } });

describe('RangeSlider', () => {
  it('gives a screen reader two adjustable thumbs, named and valued in rupees', async () => {
    await render(<Harness />);
    const low = lowThumb();
    expect(low.props.accessibilityValue).toEqual({ min: 0, max: 10_000, now: 500, text: '₹500' });
    expect(low.props.accessibilityActions).toEqual([{ name: 'increment' }, { name: 'decrement' }]);
    expect(highThumb().props.accessibilityValue).toEqual({ min: 0, max: 10_000, now: 3000, text: '₹3,000' });
  });

  it('moves a thumb one step for each increment or decrement, and reports it', async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<Harness onChange={onChange} onChangeEnd={onChangeEnd} />);
    await step(lowThumb(), 'increment');
    expect(onChange).toHaveBeenLastCalledWith(600, 3000);
    expect(onChangeEnd).toHaveBeenLastCalledWith(600, 3000);
    expect(lowThumb().props.accessibilityValue).toMatchObject({ now: 600, text: '₹600' });
    await step(highThumb(), 'decrement');
    expect(onChange).toHaveBeenLastCalledWith(600, 2900);
    expect(highThumb().props.accessibilityValue).toMatchObject({ now: 2900, text: '₹2,900' });
  });

  it('stops a thumb at the other one', async () => {
    const onChange = jest.fn();
    await render(<Harness initialLow={2800} initialHigh={3000} onChange={onChange} />);
    await step(lowThumb(), 'increment');
    await step(lowThumb(), 'increment');
    expect(lowThumb().props.accessibilityValue).toMatchObject({ now: 3000 });
    expect(onChange).toHaveBeenCalledTimes(2);
    await step(lowThumb(), 'increment');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(lowThumb().props.accessibilityValue).toMatchObject({ now: 3000 });
    await step(highThumb(), 'decrement');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(highThumb().props.accessibilityValue).toMatchObject({ now: 3000 });
  });

  it('stops a thumb at the bounds', async () => {
    const onChange = jest.fn();
    await render(<Harness initialLow={100} initialHigh={9900} onChange={onChange} />);
    await step(lowThumb(), 'decrement');
    expect(lowThumb().props.accessibilityValue).toMatchObject({ now: 0 });
    await step(lowThumb(), 'decrement');
    await step(highThumb(), 'increment');
    expect(highThumb().props.accessibilityValue).toMatchObject({ now: 10_000 });
    await step(highThumb(), 'increment');
    expect(onChange.mock.calls).toEqual([
      [0, 9900],
      [0, 10_000],
    ]);
  });

  it('draws the grey track 11 in from each side, the navy span between the thumbs, and two ringed thumbs', async () => {
    await render(<Harness />);
    await measure();
    const track = screen.getByTestId('price').children[0];
    if (track === undefined || typeof track === 'string') throw new Error('no track');
    expect(track).toHaveStyle({ left: 11, right: 11, height: 3, borderRadius: 2, backgroundColor: lightColors.border });
    const span = screen.getByTestId('price').children[1];
    if (span === undefined || typeof span === 'string') throw new Error('no span');
    expect(span).toHaveStyle({ height: 3, backgroundColor: lightColors.brand });
    const spanStyle = StyleSheet.flatten(span.props.style);
    expect(spanStyle.left).toBeCloseTo(11 + 16.8);
    expect(spanStyle.width).toBeCloseTo(100.8 - 16.8);

    const low = lowThumb();
    expect(low).toHaveStyle({ width: 44, height: 44, left: -11 });
    expect(StyleSheet.flatten(low.props.style).transform?.[0]).toEqual({ translateX: expect.closeTo(16.8) });
    expect(StyleSheet.flatten(highThumb().props.style).transform?.[0]).toEqual({ translateX: expect.closeTo(100.8) });
    expect(low.children[0]).toHaveStyle({
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: lightColors.brand,
      backgroundColor: lightColors.card,
    });
  });

  it('keeps the thumbs out of sight until the slider is measured', async () => {
    await render(<Harness />);
    expect(lowThumb()).toHaveStyle({ opacity: 0 });
    await measure();
    expect(lowThumb()).not.toHaveStyle({ opacity: 0 });
  });
});

describe('RangeSlider dragged', () => {
  const onChange = jest.fn();
  const onChangeEnd = jest.fn();

  /** A slider whose parent only listens, so the drag is the only thing that moves it. */
  async function open(low: number, high: number) {
    await render(
      <GestureHandlerRootView>
        <RangeSlider
          min={0}
          max={10_000}
          step={100}
          low={low}
          high={high}
          onChange={onChange}
          onChangeEnd={onChangeEnd}
          lowLabel="Minimum price"
          highLabel="Maximum price"
          formatValue={rupees}
          testID="price"
        />
      </GestureHandlerRootView>,
    );
    await measure();
  }

  /** Lets the JS-thread callbacks run. */
  async function settle() {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  }

  /** A finger that lands at `x` on the slider and moves by each of `moves` in turn, then lets go. */
  const drag = (x: number, moves: number[]) =>
    act(async () => {
      const pan = createGestureController('price-pan');
      pan.begin({ x, translationX: 0 });
      const [first = 0, ...rest] = moves;
      pan.activate({ x: x + first, translationX: first });
      await settle();
      for (const move of rest) {
        pan.update({ x: x + move, translationX: move });
        await settle();
      }
      pan.end({ x: x + (moves.at(-1) ?? 0), translationX: moves.at(-1) ?? 0 });
      await settle();
    });

  beforeEach(() => {
    onChange.mockClear();
    onChangeEnd.mockClear();
  });

  it('moves the thumb under the finger in steps, reporting only changes, and stops it at the other', async () => {
    await open(500, 3000);
    // The low thumb's centre is 11 + 16.8 from the slider's left.
    await drag(11 + 16.8, [4, 5, 33.6, 400]);
    expect(onChange.mock.calls).toEqual([
      [600, 3000],
      [1500, 3000],
      [3000, 3000],
    ]);
    expect(onChangeEnd).toHaveBeenCalledTimes(1);
    expect(onChangeEnd).toHaveBeenCalledWith(3000, 3000);
  });

  it('takes the thumb nearer to where the finger landed', async () => {
    await open(500, 3000);
    await drag(11 + 100.8 + 6, [-4, -33.6]);
    expect(onChange.mock.calls).toEqual([
      [500, 2900],
      [500, 2000],
    ]);
    expect(onChangeEnd).toHaveBeenCalledWith(500, 2000);
  });

  it('separates thumbs that sit together by the way the finger moves', async () => {
    await open(5000, 5000);
    await drag(11 + TRACK_WIDTH / 2, [34]);
    expect(onChangeEnd).toHaveBeenLastCalledWith(5000, 6000);
    await screen.unmount();
    await open(5000, 5000);
    await drag(11 + TRACK_WIDTH / 2, [-34]);
    expect(onChangeEnd).toHaveBeenLastCalledWith(4000, 5000);
  });

  // ₹500 and ₹1,000 sit 16.8 apart, less than a thumb's width, so the two thumbs overlap.
  it('narrows a narrow range: the thumb under the finger moves, not the one the finger moves towards', async () => {
    await open(500, 1000);
    await drag(11 + 16.8, [5, 10]);
    expect(onChange.mock.calls).toEqual([
      [600, 1000],
      [800, 1000],
    ]);
    expect(onChangeEnd).toHaveBeenLastCalledWith(800, 1000);
    await screen.unmount();
    onChange.mockClear();
    await open(500, 1000);
    await drag(11 + 33.6, [-5, -10]);
    expect(onChange.mock.calls).toEqual([
      [500, 900],
      [500, 700],
    ]);
    expect(onChangeEnd).toHaveBeenLastCalledWith(500, 700);
  });

  it('lets the way the finger moves decide when it lands midway between two thumbs', async () => {
    await open(500, 1000);
    await drag(11 + 25.2, [-5]);
    expect(onChangeEnd).toHaveBeenLastCalledWith(400, 1000);
    await screen.unmount();
    await open(500, 1000);
    await drag(11 + 25.2, [5]);
    expect(onChangeEnd).toHaveBeenLastCalledWith(500, 1100);
  });

  it('keeps a thumb dragged past the end of the track at the bound', async () => {
    await open(500, 3000);
    await drag(11 + 100.8, [500]);
    expect(onChangeEnd).toHaveBeenCalledWith(500, 10_000);
  });
});

describe('RangeSlider in dark', () => {
  it('draws the track #2E2622, the span amber and the thumbs #1A1512 with an amber ring', async () => {
    const result = await renderInScheme(<Harness />, 'dark');
    await measure();
    const [track, span] = screen.getByTestId('price').children;
    if (typeof track !== 'object' || typeof span !== 'object') throw new Error('no track');
    expect(track).toHaveStyle({ backgroundColor: '#2E2622' });
    expect(span).toHaveStyle({ backgroundColor: '#FAB62A' });
    for (const thumb of [lowThumb(), highThumb()]) {
      expect(thumb.children[0]).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#FAB62A' });
    }
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    expect(await findUnchangedColours(<Harness />)).toEqual([]);
  });
});
