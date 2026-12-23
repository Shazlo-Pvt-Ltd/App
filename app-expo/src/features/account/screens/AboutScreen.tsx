import { Image, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Icon, makeStyles, Text } from '../../../ui';
import { PageHeader } from '../components/AuthParts';
import { contactMailUrl, INSTAGRAM_URL, openExternal, WEBSITE_URL } from '../externalLinks';

export interface AboutScreenProps {
  onBack: () => void;
}

/** The gold wordmark, 204 by 59 as in the design (the image is 308 by 89). */
const LOGO = require('../../../../assets/design/logo-about.png') as number;
const LOGO_WIDTH_DP = 204;
const LOGO_HEIGHT_DP = 59;
const CHEVRON_DP = 18;

function LinkRow({ label, url }: { label: string; url: string }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label} onPress={() => openExternal(url)} style={styles.row}>
      <Text variant="body">{label}</Text>
      <Icon name="chevR" size={CHEVRON_DP} color="textTertiary" />
    </Pressable>
  );
}

/** The design screen "About us" (S-42). The copy is the app's own; the design's is placeholder text. */
export function AboutScreen({ onBack }: AboutScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <PageHeader title={t('about.title')} backLabel={t('common.back')} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.logoBlock}>
          <Image
            source={LOGO}
            accessibilityLabel="Shazlo"
            style={{ width: LOGO_WIDTH_DP, height: LOGO_HEIGHT_DP }}
            resizeMode="contain"
          />
        </View>
        <Text variant="lead" style={styles.story}>
          {t('about.lead')}
        </Text>
        <Text variant="paragraph" color="textSecondary" style={styles.story}>
          {t('about.body')}
        </Text>
        <Text variant="subheading" style={styles.subheading}>
          {t('about.madeInTitle')}
        </Text>
        <Text variant="paragraph" color="textSecondary" style={styles.team}>
          {t('about.madeInBody')}
        </Text>
        <View style={styles.grow} />
        <View style={styles.links}>
          {/* The design has an Instagram row first; it shows once the account's address is known. */}
          {INSTAGRAM_URL ? <LinkRow label={t('about.instagram')} url={INSTAGRAM_URL} /> : null}
          <LinkRow label={t('about.website')} url={WEBSITE_URL} />
          <LinkRow label={t('about.contact')} url={contactMailUrl()} />
        </View>
        <Text variant="caption" color="textTertiary" style={styles.company}>
          {t('about.company')}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

// Positions as in S-42, from the top of the safe area. The header ends at 58, the logo's top is at
// 98 and the line under it at 188. The story starts 21 below the line, the second paragraph 21 below
// the story, Made in Ahmedabad 24 below that and the team line 18 below it. The links sit at the
// bottom on a 52 pitch, and the company line 22 below their last line.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 24 },
  logoBlock: {
    alignItems: 'center',
    paddingTop: 40,
    paddingBottom: 31,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  story: { marginTop: 21 },
  subheading: { marginTop: 24 },
  team: { marginTop: 18 },
  grow: { flexGrow: 1, minHeight: 24 },
  links: { borderTopWidth: 1, borderTopColor: c.border },
  // 51 high plus the 1 line under it. The chevron's box ends 2 short of the 20 inset (x 350 to 368).
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    paddingRight: 2,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  company: { marginTop: 21, textAlign: 'center' },
}));
