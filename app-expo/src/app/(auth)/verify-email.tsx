import { useRouter } from 'expo-router';

import { VerifyEmailScreen } from '../../features/account';

export default function VerifyEmailRoute() {
  const router = useRouter();
  return (
    <VerifyEmailScreen
      onDone={() => (router.canDismiss() ? router.dismissAll() : router.replace('/'))}
      onChangeEmail={() => router.replace('/sign-up')}
    />
  );
}
