import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../../application/RequireAccount';
import { ClosetShareScreen } from '../../../features/closets';

/** Share closet, from the people row on a closet. */
export default function ClosetShareRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  return (
    <RequireAccount area="closets">
      <ClosetShareScreen closetId={id} onBack={() => router.back()} />
    </RequireAccount>
  );
}
