import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function DeckScreen() {
  const { t } = useTranslation();
  return (
    <PendingScreen title={t('screens.deck')} note={t('common.builtIn', { phase: 'P2 (swipe engine and feed)' })} />
  );
}
