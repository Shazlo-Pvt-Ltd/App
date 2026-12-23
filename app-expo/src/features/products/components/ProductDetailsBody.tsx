import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, ScrollView, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, fontFamily, makeStyles, radii } from '../../../ui';
import { useProductDetails } from '../api/productDetails';
import { reviewPhotos, useProductReviews, type ProductReview } from '../api/productReviews';
import { ReviewPhotoViewer } from './ReviewPhotoViewer';

export interface ProductDetailsBodyProps {
  productId: string;
}

/**
 * The sections on the back of a card (S-12, the card flipped): Description, Material, Return and
 * delivery, and Reviews. A section Core has nothing for is left out, and so is Reviews while they
 * load, when they fail to load, or when there are none: the design draws no state for those.
 *
 * Left out on purpose: the size each reviewer bought (Core's reviews have no size yet), and any
 * return or delivery promise Core does not state.
 */
export function ProductDetailsBody({ productId }: ProductDetailsBodyProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const state = useProductDetails(productId);
  const reviews = useProductReviews(productId);
  const [openPhoto, setOpenPhoto] = useState<string | null>(null);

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
    <>
      <ScrollView contentContainerStyle={styles.body} persistentScrollbar>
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
        {reviews.length > 0 ? <Reviews reviews={reviews} onOpenPhoto={setOpenPhoto} /> : null}
      </ScrollView>
      <ReviewPhotoViewer url={openPhoto} onClose={() => setOpenPhoto(null)} />
    </>
  );
}

function Section({ title, text }: { title: string; text: string }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <NativeText style={styles.heading} accessibilityRole="header">
        {title}
      </NativeText>
      <NativeText style={styles.paragraph}>{text}</NativeText>
    </View>
  );
}

/**
 * The heading, then, when any review has photos, the caption and a row of every photo; then one
 * card per review with the first name and the first line of what they wrote.
 */
function Reviews({ reviews, onOpenPhoto }: { reviews: readonly ProductReview[]; onOpenPhoto: (url: string) => void }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const photos = reviewPhotos(reviews);
  return (
    <View>
      <NativeText style={styles.heading} accessibilityRole="header">
        {t('products.reviews')}
      </NativeText>
      {photos.length > 0 ? (
        <>
          <NativeText style={styles.caption}>{t('products.reviewPhotos')}</NativeText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.photoRow}
            contentContainerStyle={styles.photos}
            testID="review-photos"
          >
            {photos.map((photo, index) => (
              <Pressable
                key={photo.key}
                accessibilityRole="imagebutton"
                accessibilityLabel={t('products.reviewPhoto', { index: index + 1, total: photos.length })}
                accessibilityHint={t('products.reviewPhotoHint')}
                onPress={() => onOpenPhoto(photo.url)}
              >
                <Image source={{ uri: photo.url }} contentFit="cover" cachePolicy="memory-disk" style={styles.photo} />
              </Pressable>
            ))}
          </ScrollView>
        </>
      ) : null}
      <View style={[styles.reviewCards, photos.length > 0 ? styles.belowPhotos : styles.belowHeading]}>
        {reviews.map((review) => (
          <View key={review.id} style={styles.reviewCard} accessible>
            <NativeText style={styles.reviewer} numberOfLines={1}>
              {review.authorFirstName?.trim() || t('products.reviewer')}
            </NativeText>
            <NativeText style={styles.reviewText} numberOfLines={1}>
              {review.body}
            </NativeText>
          </View>
        ))}
      </View>
    </View>
  );
}

// As in S-12: the body padded 20 at the top, 20 left and 26 right (the 22 at the foot is the
// app's), with 18 between sections and 5 within one; headings 17/600, text 15 at 21.3 in the
// secondary grey (warm in dark). Reviews: the caption 5 below the heading, the photos 7 below it, the cards 14
// below those. A review card is 304 by 60 with a 1dp border drawn inside, so the padding gives the
// border back (text 12 from the top and 14 from the sides). The design shows one review card, so
// the 8 between cards is ours.
const useStyles = makeStyles((c) => ({
  body: { paddingTop: 20, paddingLeft: 20, paddingRight: 26, paddingBottom: 22, gap: 18 },
  message: { gap: 14 },
  section: { gap: 5 },
  heading: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 17, lineHeight: 21 },
  paragraph: { color: c.textSecondary, fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21.3 },
  caption: { marginTop: 5, color: c.textTertiary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 17 },
  photoRow: { marginTop: 7, flexGrow: 0 },
  photos: { gap: 6 },
  photo: { width: 56, height: 74, borderRadius: radii.size, backgroundColor: c.cardPlaceholder },
  reviewCards: { gap: 8 },
  belowPhotos: { marginTop: 14 },
  belowHeading: { marginTop: 5 },
  reviewCard: {
    width: 304,
    maxWidth: '100%',
    gap: 4,
    paddingTop: 11,
    paddingHorizontal: 13,
    paddingBottom: 8,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radii.field,
    backgroundColor: c.card,
  },
  reviewer: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 18 },
  reviewText: { color: c.textSecondary, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 17 },
  placeholder: { height: 14, borderRadius: 7, backgroundColor: c.cardPlaceholder },
}));
