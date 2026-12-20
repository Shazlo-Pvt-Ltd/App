import { useState } from 'react';
import { StyleSheet, Text as NativeText, TextInput, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { colors, fontFamily } from '../../../ui';
import { paiseFromInput, PRICE_ACCESSIBLE_STEP_PAISE, PRICE_STEP_PAISE } from '../domain/filterEditing';

export interface PriceRangeProps {
  /** The lowest price picked; null: no lower end. */
  minPaise: number | null;
  /** The highest price picked; null: no upper end. */
  maxPaise: number | null;
  /** The slider's right end, which means "no limit" ("₹5,000+"). */
  topPaise: number;
  /** Gives the two ends, in either order; the caller decides what they mean. */
  onChange: (a: number, b: number) => void;
}

const THUMB_DP = 24;

function clamp(value: number, top: number): number {
  return Math.min(top, Math.max(0, value));
}

function snap(value: number): number {
  return Math.round(value / PRICE_STEP_PAISE) * PRICE_STEP_PAISE;
}

/**
 * The Price tab (design screen "Filters"): the range picked, a slider with two dots from ₹0 to
 * the top ("₹5,000+"), Min and Max boxes, and "Drag the dots or type a price."
 *
 * A finger anywhere on the slider moves the nearer dot. Each dot is also an adjustable control
 * for screen readers (₹500 a swipe). A box is applied when typing ends; something unreadable
 * puts the box back to the price picked.
 */
export function PriceRange({ minPaise, maxPaise, topPaise, onChange }: PriceRangeProps) {
  const { t } = useTranslation();
  const low = minPaise ?? 0;
  const high = maxPaise ?? topPaise;
  const [width, setWidth] = useState(0);
  /** What is being typed in a box; null while the box shows the price picked. */
  const [minTyped, setMinTyped] = useState<string | null>(null);
  const [maxTyped, setMaxTyped] = useState<string | null>(null);

  const topText = t('filters.price.top', { price: formatPaise(topPaise) });
  const highText = maxPaise === null ? topText : formatPaise(high);
  const pct = (value: number) => (topPaise > 0 ? (clamp(value, topPaise) / topPaise) * 100 : 0);

  function onLayout(event: LayoutChangeEvent): void {
    setWidth(event.nativeEvent.layout.width);
  }

  /** A finger on the slider moves the nearer dot to it; where they meet, the one on its side. */
  function moveTo(x: number): void {
    if (width <= 0) return;
    const at = clamp(snap((x / width) * topPaise), topPaise);
    const toLow = Math.abs(at - low);
    const toHigh = Math.abs(at - high);
    if (toLow < toHigh || (toLow === toHigh && at < low)) onChange(at, high);
    else onChange(low, at);
  }

  const drag = Gesture.Pan()
    .runOnJS(true)
    .withTestId('price-pan')
    .minDistance(0)
    .onBegin((event) => moveTo(event.x))
    .onUpdate((event) => moveTo(event.x));

  function adjust(which: 'low' | 'high', direction: 1 | -1): void {
    const from = which === 'low' ? low : high;
    const moved = clamp(from + direction * PRICE_ACCESSIBLE_STEP_PAISE, topPaise);
    if (which === 'low') onChange(moved, high);
    else onChange(low, moved);
  }

  function applyMin(): void {
    if (minTyped === null) return;
    const typed = minTyped.trim() === '' ? 0 : paiseFromInput(minTyped);
    setMinTyped(null);
    if (typed !== null) onChange(clamp(typed, topPaise), high);
  }

  function applyMax(): void {
    if (maxTyped === null) return;
    const typed = maxTyped.trim() === '' ? topPaise : paiseFromInput(maxTyped);
    setMaxTyped(null);
    if (typed !== null) onChange(low, Math.min(typed, topPaise));
  }

  function thumb(which: 'low' | 'high') {
    const value = which === 'low' ? low : high;
    const text = which === 'low' ? formatPaise(low) : highText;
    return (
      <View
        testID={`price-${which}`}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t(which === 'low' ? 'filters.price.lowest' : 'filters.price.highest')}
        accessibilityValue={{ min: 0, max: topPaise, now: value, text }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => adjust(which, event.nativeEvent.actionName === 'increment' ? 1 : -1)}
        style={[styles.thumb, { left: `${pct(value)}%`, marginLeft: -THUMB_DP / 2 }]}
      />
    );
  }

  return (
    <View style={styles.root}>
      <NativeText style={styles.range} accessibilityLiveRegion="polite">
        {t('filters.price.range', { low: formatPaise(low), high: highText })}
      </NativeText>
      <GestureDetector gesture={drag}>
        <View testID="price-slider" style={styles.slider} onLayout={onLayout} hitSlop={{ top: 10, bottom: 10 }}>
          <View style={styles.track} />
          <View style={[styles.active, { left: `${pct(low)}%`, right: `${100 - pct(high)}%` }]} />
          {thumb('low')}
          {thumb('high')}
        </View>
      </GestureDetector>
      <View style={styles.ends} importantForAccessibility="no-hide-descendants">
        <NativeText style={styles.end}>{formatPaise(0)}</NativeText>
        <NativeText style={styles.end}>{topText}</NativeText>
      </View>
      <View style={styles.boxes}>
        <View style={styles.box}>
          <NativeText style={styles.boxLabel}>{t('filters.price.min')}</NativeText>
          <TextInput
            accessibilityLabel={t('filters.price.min')}
            value={minTyped ?? (minPaise === null ? '' : formatPaise(minPaise))}
            onChangeText={setMinTyped}
            onEndEditing={applyMin}
            onSubmitEditing={applyMin}
            placeholder={formatPaise(0)}
            placeholderTextColor={colors.placeholder}
            keyboardType="number-pad"
            style={styles.input}
          />
        </View>
        <View style={styles.box}>
          <NativeText style={styles.boxLabel}>{t('filters.price.max')}</NativeText>
          <TextInput
            accessibilityLabel={t('filters.price.max')}
            value={maxTyped ?? (maxPaise === null ? '' : formatPaise(maxPaise))}
            onChangeText={setMaxTyped}
            onEndEditing={applyMax}
            onSubmitEditing={applyMax}
            placeholder={topText}
            placeholderTextColor={colors.placeholder}
            keyboardType="number-pad"
            style={styles.input}
          />
        </View>
      </View>
      <NativeText style={styles.help}>{t('filters.price.help')}</NativeText>
    </View>
  );
}

// As in the screen: 18 between parts; the range 20/700; the slider 28 high, inset 11 so the dots
// fit, a 4 track #E3E3E8 with the picked part navy, 24 white dots ringed navy; the ends 12, 10
// closer; Min / Max labels 12/600 over 46 boxes with 12 corners; the help 13 at 1.4.
const styles = StyleSheet.create({
  root: { gap: 18, paddingTop: 4 },
  range: { color: colors.textPrimary, fontFamily: fontFamily.bold, fontSize: 20, letterSpacing: -0.3 },
  slider: { height: 28, marginHorizontal: 11 },
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 12,
    height: 4,
    borderRadius: 999,
    backgroundColor: colors.sliderTrack,
  },
  active: { position: 'absolute', top: 12, height: 4, borderRadius: 999, backgroundColor: colors.brand },
  thumb: {
    position: 'absolute',
    top: 2,
    width: THUMB_DP,
    height: THUMB_DP,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.brand,
    backgroundColor: colors.background,
    shadowColor: '#111111',
    shadowOpacity: 0.2,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -10 },
  end: { color: colors.placeholder, fontFamily: fontFamily.regular, fontSize: 12 },
  boxes: { flexDirection: 'row', gap: 10 },
  box: { flex: 1, gap: 6, minWidth: 0 },
  boxLabel: { color: colors.textSecondary, fontFamily: fontFamily.semibold, fontSize: 12 },
  input: {
    height: 46,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.borderControl,
    borderRadius: 12,
    backgroundColor: colors.background,
    color: colors.textPrimary,
    fontFamily: fontFamily.semibold,
    fontSize: 15,
  },
  help: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18 },
});
