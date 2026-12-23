import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import {
  APPEARANCE_PREFERENCES,
  BottomSheet,
  RadioRow,
  Text,
  useAppearance,
  type AppearancePreference,
} from '../../../ui';

export interface AppearanceSheetProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * The Appearance choice from Profile (no design): Light, Dark and System as radio rows in a bottom sheet.
 * A tap applies the choice at once, saves it on the phone (the theme's store) and closes the sheet
 * (decision D3). The kit draws the sheet and the radios, so it follows the theme it sets.
 */
export function AppearanceSheet({ visible, onClose }: AppearanceSheetProps) {
  const { t } = useTranslation();
  const { preference, setPreference } = useAppearance();

  function choose(next: AppearancePreference): void {
    setPreference(next);
    onClose();
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      accessibilityLabel={t('appearance.title')}
      testID="appearance-sheet"
    >
      <View style={styles.content}>
        <Text variant="heading" accessibilityRole="header">
          {t('appearance.title')}
        </Text>
        <View accessibilityRole="radiogroup" style={styles.choices}>
          {APPEARANCE_PREFERENCES.map((p) => (
            <RadioRow key={p} label={t(`appearance.${p}`)} checked={preference === p} onPress={() => choose(p)} />
          ))}
        </View>
      </View>
    </BottomSheet>
  );
}

// No design: the insets of Profile's Terms and privacy sheet (16 at the sides, the title 11 under the
// grabber, 24 at the bottom). No colour here: the kit's sheet, text and radios carry the theme.
const styles = StyleSheet.create({
  content: { paddingTop: 11, paddingHorizontal: 16, paddingBottom: 24 },
  choices: { marginTop: 8 },
});
