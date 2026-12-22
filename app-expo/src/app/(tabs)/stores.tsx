import { useRouter } from 'expo-router';

import { showStore } from '../../features/feed';
import { StoresScreen } from '../../features/stores';

/** Stores. Tapping one opens Discover with that store alone (P5 decision D2). */
export default function StoresRoute() {
  const router = useRouter();
  return (
    <StoresScreen
      onOpen={(store) => {
        if (showStore(store)) router.navigate('/');
      }}
    />
  );
}
