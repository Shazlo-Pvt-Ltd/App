import { Pressable, Text as NativeText } from 'react-native';

import { fontFamily, makeStyles, radii } from '../../../ui';

/**
 * - `normal`: another size of the piece, to change the line to.
 * - `chosen`: the line's size.
 * - `soldOut`: a size that cannot be bought, the line's own included.
 * - `held`: a size another line of the bag already holds.
 */
export type BagSizeChipState = 'normal' | 'chosen' | 'soldOut' | 'held';

export interface BagSizeChipProps {
  label: string;
  state: BagSizeChipState;
  /** What a screen reader says for it: the size and what tapping it does. */
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
}

/** 6 apart in the row: 3 each side, 8 above and below, gives 44 x 48. */
const HIT_SLOP = { top: 8, bottom: 8, left: 3, right: 3 };

/**
 * A size chip on a bag line (S-28, S-29): 38 x 32 with 8 corners and a 14 label. The chosen size is
 * pale navy in a 2dp navy ring; a sold-out size is dashed and struck through; a size another line
 * holds is greyed, as in the sizes sheet. A chip disabled while a change is on its way is dimmed, as a
 * disabled Button is, so it does not look tappable (a sold-out chip already reads as one that is not).
 */
export function BagSizeChip({ label, state, accessibilityLabel, onPress, disabled = false }: BagSizeChipProps) {
  const styles = useStyles();
  const chip = { normal: styles.normal, chosen: styles.chosen, soldOut: styles.soldOut, held: styles.held } as const;
  const text = {
    normal: styles.textNormal,
    chosen: styles.textChosen,
    soldOut: styles.textSoldOut,
    held: styles.textHeld,
  } as const;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: state === 'chosen', disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={HIT_SLOP}
      style={[styles.chip, chip[state], disabled && state !== 'soldOut' ? styles.waiting : null]}
    >
      <NativeText style={[styles.text, text[state]]} numberOfLines={1}>
        {label}
      </NativeText>
    </Pressable>
  );
}

// As in the screens: 38 x 32, 8 corners, a 1dp #D1D1D6 border on white, 14/400 #111111. Chosen:
// #E7EFF6 in a 2dp #143A5E border, 14/700 #143A5E. Sold out: dashed, 14/400 #8A8A90 struck.
// Dark (dark.md S-28): chosen #241D19 in a #FAB62A border with a #FFFCE3 label; sold out a dashed
// #4A3F37 border with #9A8E80 struck. Never a red border on a sold-out size: the red is the line's.
const useStyles = makeStyles((c) => ({
  chip: {
    minWidth: 38,
    height: 32,
    paddingHorizontal: 7,
    borderRadius: radii.size,
    borderWidth: 1,
    borderColor: c.chipBorder,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  normal: {},
  chosen: { borderWidth: 2, borderColor: c.brand, backgroundColor: c.brandSoft, paddingHorizontal: 6 },
  soldOut: { borderStyle: 'dashed' },
  held: { backgroundColor: c.surface },
  waiting: { opacity: 0.6 },
  text: { color: c.textPrimary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 17 },
  textNormal: {},
  textChosen: { color: c.textBrand, fontFamily: fontFamily.bold },
  textSoldOut: { color: c.placeholder, textDecorationLine: 'line-through' },
  textHeld: { color: c.textTertiary },
}));
