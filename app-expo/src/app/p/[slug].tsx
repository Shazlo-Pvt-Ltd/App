import { Redirect, useLocalSearchParams } from 'expo-router';

import { productIdFromShareSlug } from '../../features/products';
import { useTranslation } from '../../lib/i18n';
import { PendingScreen } from '../../ui';

/** A product's share link, `www.shazlo.store/p/<name>--<id>`, opened in the app (App Links). */
export default function ProductLinkRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { t } = useTranslation();
  const id = productIdFromShareSlug(slug ?? '');
  if (!id) return <PendingScreen title={t('notFound.title')} note={t('notFound.body')} />;
  return <Redirect href={{ pathname: '/product/[id]', params: { id } }} />;
}
