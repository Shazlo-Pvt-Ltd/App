import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { RequireAccount } from '../../application/RequireAccount';
import { ClosetsScreen } from '../../features/closets';

/** My Closets, for customers (guests see the join gate). Asked for again each time it comes into view. */
export default function ClosetsRoute() {
  const router = useRouter();
  const [visit, setVisit] = useState(0);
  // Stable, so the grid's cells are not drawn again on every render.
  const open = useCallback((id: string) => router.push({ pathname: '/closets/[id]', params: { id } }), [router]);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
    }, []),
  );
  return (
    <RequireAccount area="closets">
      <ClosetsScreen visit={visit} onOpen={open} />
    </RequireAccount>
  );
}
