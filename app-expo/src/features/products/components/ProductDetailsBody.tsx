import { ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily } from '../../../ui';
import { useProductDetails } from '../api/productDetails';

export interface ProductDetailsBodyProps {
  productId: string;
}

/**
 * The sections on the back of a card (design screen "Product", the card flipped): Description,
 * Material, and Return and delivery. A section Core has nothing for is left out.
 *
 * Left out on purpose: the design's Reviews section (Core has no ratings or reviews), and any
 * return or delivery promise Core does not state.
 */
export function ProductDetailsBody({ productId }: ProductDetailsBodyProps) {
  const { t } = useTranslation();
  const state = useProductDetails(productId);

  if (state.kind === 'loading') {
    return (
      <View style={styles.body} accessibilityLabel={t('products.loading')} testID="product-details-loading">
        {[0, 1, 2].map((row) => (
          <View key={row} style={styles.placeholder} />
        ))}
      </View>
    );
  }
  if (state.kind === 'failed' || state.kind === 'gone') {
    return (
      <View style={[styles.body, styles.message]}>
        <NativeText style={styles.paragraph}>
          {t(state.kind === 'gone' ? 'products.gone' : 'products.loadFailed')}
        </NativeText>
        {state.kind === 'failed' ? (
          <Button label={t('products.tryAgain')} variant="secondary" size="compact" onPress={state.retry} />
        ) : null}
      </View>
    );
  }

  const { description, fabric, returnable, returnWindowDays } = state.details;
  return (
    <ScrollView contentContainerStyle={styles.body}>
      {description ? <Section title={t('products.description')} text={description} /> : null}
      {fabric ? <Section title={t('products.material')} text={fabric} /> : null}
      <Section
        title={t('products.returns')}
        text={
          returnable && returnWindowDays > 0
            ? t('products.returnWindow', { count: returnWindowDays })
            : t('products.notReturnable')
        }
      />
    </ScrollView>
  );
}

function Section({ title, text }: { title: string; text: string }) {
  return (
    <View style={styles.section}>
      <NativeText style={styles.heading} accessibilityRole="header">
        {title}
      </NativeText>
      <NativeText style={styles.paragraph}>{text}</NativeText>
    </View>
  );
}

// As in the screen: the body padded 18 20 22 with 20 between sections, 6 within one; headings
// 16/600, text 14 at 1.5 line height in the secondary grey.
const styles = StyleSheet.create({
  body: { paddingTop: 18, paddingHorizontal: 20, paddingBottom: 22, gap: 20 },
  message: { gap: 14 },
  section: { gap: 6 },
  heading: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16 },
  paragraph: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21 },
  placeholder: { height: 14, borderRadius: 7, backgroundColor: colors.cardPlaceholder },
});
