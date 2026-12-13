import Ionicons from '@expo/vector-icons/Ionicons';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, radii, Text } from '../../../ui';
import { PageHeader } from '../components/AuthParts';
import { CONTACT_EMAIL } from '../externalLinks';

export interface HelpScreenProps {
  onBack: () => void;
  /** "Where is my order?" and "How do I return something?": returns start from an order. */
  onOrders: () => void;
  onClosets: () => void;
}

const CHEVRON_DP = 18;
const MAIL_ICON_DP = 20;

function QuestionRow({ label, last, onPress }: { label: string; last?: boolean; onPress: () => void }) {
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
      <Ionicons name="chevron-forward" size={CHEVRON_DP} color={colors.textTertiary} />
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
  const emailUs = () => void Linking.openURL(`mailto:${CONTACT_EMAIL}`).catch(() => undefined);
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <PageHeader title={t('help.title')} backLabel={t('common.back')} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.body}>
        <Text variant="sectionLabel" color="textTertiary" style={styles.label}>
          {t('help.commonQuestions')}
        </Text>
        <View style={styles.card}>
          <QuestionRow label={t('help.whereIsMyOrder')} onPress={onOrders} />
          <QuestionRow label={t('help.howToReturn')} onPress={onOrders} />
          <QuestionRow label={t('help.howClosetsWork')} last onPress={onClosets} />
        </View>
        <View style={styles.grow} />
        <View style={styles.contact}>
          <Text variant="cardTitle">{t('help.stillNeedHelp')}</Text>
          <Text variant="body" color="textSecondary" style={styles.contactBody}>
            {t('help.replyWithinADay')}
          </Text>
          <View style={styles.email}>
            <Ionicons name="mail-outline" size={MAIL_ICON_DP} color={colors.brand} />
            <Text variant="strong" color="brand">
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
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { flexGrow: 1, gap: 18, paddingTop: 8, paddingHorizontal: 16, paddingBottom: 24 },
  label: { paddingHorizontal: 4 },
  card: { marginTop: -10, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 54,
    paddingHorizontal: 16,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLabel: { flex: 1 },
  grow: { flexGrow: 1 },
  contact: { gap: 10, padding: 18, borderRadius: 16, backgroundColor: colors.surfaceSoft },
  contactBody: { lineHeight: 20.3 },
  email: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  emailButton: { marginTop: 4 },
});
