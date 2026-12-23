import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, makeStyles, radii, Text, useColors } from '../../../ui';
import { PageHeader } from '../components/AuthParts';
import { CONTACT_EMAIL, contactMailUrl, openExternal } from '../externalLinks';

export interface HelpScreenProps {
  onBack: () => void;
  /** "Where is my order?" and "How do I return something?": returns start from an order. */
  onOrders: () => void;
  onClosets: () => void;
}

const CHEVRON_DP = 18;
const MAIL_ICON_DP = 20;

function QuestionRow({ label, last, onPress }: { label: string; last?: boolean; onPress: () => void }) {
  const styles = useStyles();
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.row, last ? null : styles.rowDivider]}
    >
      <Text variant="bodyLarge" style={styles.rowLabel}>
        {label}
      </Text>
      <Ionicons name="chevron-forward" size={CHEVRON_DP} color={c.textTertiary} />
    </Pressable>
  );
}

/**
 * The design screen "Help and support" (Help in the canvas). Its "How do I find my size?" and "How do
 * I pay?" rows lead to screens that do not exist yet (the size guide, a payment answer); they are
 * added with those screens.
 */
export function HelpScreen({ onBack, onOrders, onClosets }: HelpScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const emailUs = () => openExternal(contactMailUrl());
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <PageHeader title={t('help.title')} backLabel={t('common.back')} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.body}>
        <Text variant="sectionLabel" color="textTertiary" style={styles.label}>
          {t('help.commonQuestions')}
        </Text>
        <View style={styles.card} testID="help-questions">
          <QuestionRow label={t('help.whereIsMyOrder')} onPress={onOrders} />
          <QuestionRow label={t('help.howToReturn')} onPress={onOrders} />
          <QuestionRow label={t('help.howClosetsWork')} last onPress={onClosets} />
        </View>
        <View style={styles.grow} />
        <View style={styles.contact} testID="help-contact">
          <Text variant="cardTitle">{t('help.stillNeedHelp')}</Text>
          <Text variant="body" color="textSecondary" style={styles.contactBody}>
            {t('help.replyWithinADay')}
          </Text>
          <View style={styles.email}>
            {/* An icon beside a row's text is textBrand (dark.md conflict 6): navy in light, paper in dark. */}
            <Ionicons name="mail-outline" size={MAIL_ICON_DP} color={c.textBrand} />
            <Text variant="strong" color="textBrand">
              {CONTACT_EMAIL}
            </Text>
          </View>
          <View style={styles.emailButton}>
            <Button label={t('help.emailUs')} size="large" onPress={emailUs} />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// Spacing as in the screen: padded 8 16 24, 18 between blocks; the list pulled 10 up to its label.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flexGrow: 1, gap: 18, paddingTop: 8, paddingHorizontal: 16, paddingBottom: 24 },
  label: { paddingHorizontal: 4 },
  // Filled like every other card (dark.md conflict 1): white in light, #1A1512 in dark, not the ink page.
  card: {
    marginTop: -10,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.card,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 54,
    paddingHorizontal: 16,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: c.border },
  rowLabel: { flex: 1 },
  grow: { flexGrow: 1 },
  // A soft tile on the page, not page grey (dark.md conflict 10): #F5F5F7 in light, #241D19 in dark.
  contact: { gap: 10, padding: 18, borderRadius: 16, backgroundColor: c.tile },
  contactBody: { lineHeight: 20.3 },
  email: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  emailButton: { marginTop: 4 },
}));
