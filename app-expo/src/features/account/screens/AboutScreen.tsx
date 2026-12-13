import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { colors, Text } from '../../../ui';
import { PageHeader } from '../components/AuthParts';
import { CONTACT_EMAIL, INSTAGRAM_URL, WEBSITE_URL } from '../externalLinks';

export interface AboutScreenProps {
  onBack: () => void;
}

const LOGO = require('../../../../assets/design/logo-about.png') as number;
const LOGO_WIDTH_DP = 200;
const LOGO_ASPECT = 308 / 89; // the image's own width and height
const CHEVRON_DP = 18;

function openLink(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

function LinkRow({ label, url }: { label: string; url: string }) {
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label} onPress={() => openLink(url)} style={styles.row}>
      <Text variant="bodyLarge">{label}</Text>
      <Ionicons name="chevron-forward" size={CHEVRON_DP} color={colors.textTertiary} />
    </Pressable>
  );
}

/** The design screen "About us" (About in the canvas). */
export function AboutScreen({ onBack }: AboutScreenProps) {
  const { t } = useTranslation();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <PageHeader title={t('about.title')} backLabel={t('common.back')} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.logoBlock}>
          <Image
            source={LOGO}
            accessibilityLabel="Shazlo"
            style={{ width: LOGO_WIDTH_DP, height: LOGO_WIDTH_DP / LOGO_ASPECT }}
            resizeMode="contain"
          />
        </View>
        <Text variant="lead">{t('about.lead')}</Text>
        <Text variant="paragraph" color="textSecondary">
          {t('about.body')}
        </Text>
        <Text variant="subheading" style={styles.subheading}>
          {t('about.madeInTitle')}
        </Text>
        <Text variant="paragraph" color="textSecondary">
          {t('about.madeInBody')}
        </Text>
        <View style={styles.grow} />
        <View style={styles.links}>
          {/* The design has an Instagram row; it shows once the account's address is known. */}
          {INSTAGRAM_URL ? <LinkRow label={t('about.instagram')} url={INSTAGRAM_URL} /> : null}
          <LinkRow label={t('about.website')} url={WEBSITE_URL} />
          <LinkRow label={t('about.contact')} url={`mailto:${CONTACT_EMAIL}`} />
        </View>
        <Text variant="fine" color="textTertiary" style={styles.centered}>
          {t('about.company')}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

// Spacing as in the screen: padded 8 20 28, 18 between blocks, the logo block 36 above and 28 below.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { flexGrow: 1, gap: 18, paddingTop: 8, paddingHorizontal: 20, paddingBottom: 28 },
  logoBlock: {
    alignItems: 'center',
    paddingTop: 36,
    paddingBottom: 28,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  subheading: { marginTop: 6 },
  grow: { flexGrow: 1 },
  links: { borderTopWidth: 1, borderTopColor: colors.border },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  centered: { textAlign: 'center' },
});
