import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Pressable, TextInput, View, type TextInputInstance } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import {
  clampPair,
  makeStyles,
  radii,
  RangeSlider,
  Text,
  typography,
  useColors,
  useScheme,
  type RangeThumb,
} from '../../../ui';
import { parseRupees, PRICE_STEP_RUPEES, type PriceBounds, type PriceSelection } from '../domain/filterForm';

/** What Filters asks of the price section when it applies the page. */
export interface PriceFilterHandle {
  /**
   * The prices as they stand once a field still being typed in is left: its digits snapped and
   * clamped as leaving it would. Null when neither field holds typed digits, so the picked prices
   * stand as they are.
   */
  settledPrices(): PriceSelection | null;
}

export interface PriceFilterProps {
  /** The slider's ends, in rupees. */
  bounds: PriceBounds;
  /** The low price picked, in rupees. */
  low: number;
  /** The high price picked, in rupees. */
  high: number;
  /** Either end moved, on the slider or in a field. Both values are on the ₹100 grid, low <= high. */
  onChange: (low: number, high: number) => void;
  /** For Show results, which does not take the focus, so a field may still be being typed in. */
  ref?: Ref<PriceFilterHandle>;
}

const rupees = (value: number): string => formatPaise(value * 100);

/**
 * S-16's Price, under its title: the range slider, then Min and Max fields that follow the thumbs.
 * While a field is typed in, its thumb follows every price that already fits (inside the bounds and
 * not past the other thumb). When the field is left, what it holds is snapped to the ₹100 grid and
 * clamped: to the bounds, and never past the other end, because Core refuses a minimum above the
 * maximum. It then shows its price with ₹ and Indian grouping. A field can still hold digits that do
 * not fit when the page is applied (Show results does not take the focus, and Android's Back hides
 * the keyboard without leaving the field), so `settledPrices` gives what leaving it would: Show
 * results never applies anything but the number shown.
 */
export function PriceFilter({ bounds, low, high, onChange, ref }: PriceFilterProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  /** The rupees typed into a field not yet left, by its end; null while it is empty. */
  const typedIn = useRef(new Map<RangeThumb, number | null>());

  /** The pair with one end moved, snapped and kept in order, the moved end stopping at the other. */
  function moved(end: RangeThumb, value: number, from: PriceSelection = { low, high }): PriceSelection {
    return end === 'low'
      ? clampPair(value, from.high, bounds.min, bounds.max, PRICE_STEP_RUPEES, 'low')
      : clampPair(from.low, value, bounds.min, bounds.max, PRICE_STEP_RUPEES, 'high');
  }

  /** Where a field left holding these rupees puts its end: an empty one goes back to its end of the range. */
  function leftAt(end: RangeThumb, value: number | null, from?: PriceSelection): PriceSelection {
    return moved(end, value ?? (end === 'low' ? bounds.min : bounds.max), from);
  }

  function report(next: PriceSelection): void {
    if (next.low !== low || next.high !== high) onChange(next.low, next.high);
  }

  /** As the digits come in: only a price that already fits moves the thumb. */
  function typed(end: RangeThumb, value: number | null): void {
    typedIn.current.set(end, value);
    if (value === null || value < bounds.min || value > bounds.max) return;
    if (end === 'low' ? value > high : value < low) return;
    report(moved(end, value));
  }

  /** The field was left: anything it holds is clamped. */
  function settled(end: RangeThumb, value: number | null): void {
    typedIn.current.delete(end);
    report(leftAt(end, value));
  }

  useImperativeHandle(ref, () => ({
    settledPrices() {
      if (typedIn.current.size === 0) return null;
      let pair: PriceSelection = { low, high };
      for (const [end, value] of typedIn.current) pair = leftAt(end, value, pair);
      return pair;
    },
  }));

  return (
    <View style={styles.root}>
      <RangeSlider
        min={bounds.min}
        max={bounds.max}
        step={PRICE_STEP_RUPEES}
        low={low}
        high={high}
        onChange={onChange}
        lowLabel={t('filters.lowest')}
        highLabel={t('filters.highest')}
        formatValue={rupees}
        testID="filters-price-slider"
      />
      <View style={styles.fields}>
        <PriceField
          label={t('filters.min')}
          value={low}
          onType={(value) => typed('low', value)}
          onLeave={(value) => settled('low', value)}
          testID="filters-price-min"
        />
        <PriceField
          label={t('filters.max')}
          value={high}
          onType={(value) => typed('high', value)}
          onLeave={(value) => settled('high', value)}
          testID="filters-price-max"
        />
      </View>
    </View>
  );
}

interface PriceFieldProps {
  label: string;
  /** The price this end holds, in rupees. */
  value: number;
  /** The rupees typed so far, or null while the field is empty. */
  onType: (value: number | null) => void;
  /** The field lost focus holding these rupees, or null when it was left empty. */
  onLeave: (value: number | null) => void;
  testID?: string;
}

/** The 46 field keeps the 48 touch target through the view round it (Android widens only view groups). */
const FIELD_SLOP = { top: 1, bottom: 1 };
const TEXT_INSET_DP = 14;
const BORDER_DP = 1;
/** Enough digits for any price; more would only be clamped away. */
const MAX_DIGITS = 9;

/**
 * One price field. While it has focus it holds the digits being typed (the number pad has no ₹ or
 * comma); otherwise it shows its price as '₹3,000'.
 */
function PriceField({ label, value, onType, onLeave, testID }: PriceFieldProps) {
  const styles = useStyles();
  const c = useColors();
  const dark = useScheme() === 'dark';
  const [typing, setTyping] = useState<string | null>(null);
  const input = useRef<TextInputInstance>(null);
  return (
    <View style={styles.field}>
      {/* The input says its own label, so a screen reader does not hear it twice. */}
      <Text variant="label" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {label}
      </Text>
      {/* Only a touch in the slop lands here; neither a screen reader nor a keyboard stops on it. */}
      <Pressable
        accessible={false}
        focusable={false}
        hitSlop={FIELD_SLOP}
        onPress={() => input.current?.focus()}
        style={styles.inputBox}
      >
        <TextInput
          ref={input}
          accessibilityLabel={label}
          value={typing ?? rupees(value)}
          onFocus={() => setTyping(String(value))}
          onChangeText={(text) => {
            // Only digits stay, whatever a keyboard or a paste brings.
            const digits = text.replace(/\D/g, '').slice(0, MAX_DIGITS);
            setTyping(digits);
            onType(parseRupees(digits));
          }}
          onBlur={() => {
            onLeave(typing === null ? value : parseRupees(typing));
            setTyping(null);
          }}
          keyboardType="number-pad"
          returnKeyType="done"
          autoCorrect={false}
          // Dark only: light keeps the phone's own cursor and handles.
          cursorColor={dark ? c.textPrimary : undefined}
          selectionHandleColor={dark ? c.brand : undefined}
          testID={testID}
          style={styles.input}
        />
      </Pressable>
    </View>
  );
}

// From the top of Price's title: the slider's track is centred 33.5 below it (y215.5 on S-16), so
// the 44-high slider starts 10.5 above the title's bottom; the fields' labels sit 19 below the
// thumbs (6.5 below the slider's box), and the fields 1 below their labels.
const useStyles = makeStyles((c) => ({
  root: { marginTop: -10.5 },
  fields: { flexDirection: 'row', gap: 13, marginTop: 6.5 },
  field: { flex: 1 },
  inputBox: { marginTop: 1 },
  input: {
    fontFamily: typography.body.fontFamily,
    fontSize: typography.body.fontSize,
    color: c.textPrimary,
    minHeight: 46,
    paddingVertical: 12,
    // The design's 1 border sits inside the box, so the padding gives it back.
    paddingHorizontal: TEXT_INSET_DP - BORDER_DP,
    borderWidth: BORDER_DP,
    borderColor: c.borderControl,
    borderRadius: radii.field,
    backgroundColor: c.card,
  },
}));
