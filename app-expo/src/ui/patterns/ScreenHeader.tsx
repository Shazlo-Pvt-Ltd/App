import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { Icon } from '../primitives/Icon';
import { Text } from '../primitives/Text';

/**
 * The title sizes pushed pages use, each with the x its title starts at:
 * - `title` 24/700 at 56: Create your account, a closet, Share closet.
 * - `headlineSmall` 26/700 at 56: Order details, Addresses.
 * - `headline` 28/700 at 56: Your orders, Review your order.
 * - `pageTitle` 22/700 at 52: About us, Help and support.
 * - `cardTitle` 18/600 at 46: the closet or bag name above a single card (S-25, S-30).
 */
export type ScreenTitleVariant = 'title' | 'headlineSmall' | 'headline' | 'pageTitle' | 'cardTitle';

export interface ScreenHeaderProps {
  title: string;
  onBack: () => void;
  /** `close` draws an X and says "Close", for pages that leave a flow rather than step back. */
  dismiss?: 'back' | 'close';
  /** What screen readers call the back button, such as "Back to bag". Defaults to "Back" or "Close". */
  backLabel?: string;
  titleVariant?: ScreenTitleVariant;
  /**
   * The back box's top, below the safe area. Defaults to 18 (16 for `cardTitle`), which puts each
   * title's box at 22.
   */
  topOffset?: number;
  /** One control in a 40 box on the right, such as More. */
  right?: ReactNode;
  /** The right box's distance from the screen's right edge: 20 puts More at x330 on a 390 screen. */
  rightInset?: number;
  style?: StyleProp<ViewStyle>;
}

const TITLE_X: Record<ScreenTitleVariant, number> = {
  title: 56,
  headlineSmall: 56,
  headline: 56,
  pageTitle: 52,
  cardTitle: 46,
};

const BOX_DP = 40;
const BACK_X_DP = 8;
const ICON_DP = 24;
const TITLE_TOP_DP = 22;
/** The 40 boxes keep the 48 touch target. */
const BOX_SLOP = 4;
const TITLE_RIGHT_DP = 16;
const TITLE_TO_RIGHT_BOX_DP = 8;

/**
 * The header of a pushed page (closet, orders, addresses, checkout): a 24 chevron in a 40 box at x8,
 * then a one-line title. The screen's root already keeps it below the status bar.
 */
export function ScreenHeader({
  title,
  onBack,
  dismiss = 'back',
  backLabel,
  titleVariant = 'title',
  topOffset = titleVariant === 'cardTitle' ? 16 : 18,
  right,
  rightInset = 20,
  style,
}: ScreenHeaderProps) {
  const { t } = useTranslation();
  const titleRight = right === undefined ? TITLE_RIGHT_DP : rightInset + BOX_DP + TITLE_TO_RIGHT_BOX_DP;
  return (
    <View style={[styles.root, { minHeight: topOffset + BOX_DP }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel ?? (dismiss === 'close' ? t('common.close') : t('common.back'))}
        onPress={onBack}
        hitSlop={BOX_SLOP}
        style={[styles.box, { top: topOffset, left: BACK_X_DP }]}
      >
        <Icon name={dismiss === 'close' ? 'x' : 'back'} size={ICON_DP} />
      </Pressable>
      {/* The title can start inside the back box's touch area (cardTitle at 46), so it takes no touches. */}
      <View
        style={[styles.title, { marginTop: TITLE_TOP_DP, marginLeft: TITLE_X[titleVariant], marginRight: titleRight }]}
      >
        <Text variant={titleVariant} accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
      </View>
      {right === undefined ? null : <View style={[styles.box, { top: topOffset, right: rightInset }]}>{right}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignSelf: 'stretch' },
  title: { pointerEvents: 'none' },
  box: {
    position: 'absolute',
    width: BOX_DP,
    height: BOX_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
