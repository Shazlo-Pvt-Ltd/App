import { useRouter } from 'expo-router';

import { useCloseSignIn } from '../../application/closeSignIn';
import { VerifyEmailScreen } from '../../features/account';

export default function VerifyEmailRoute() {
  const router = useRouter();
  const close = useCloseSignIn();
  return <VerifyEmailScreen onDone={close} onChangeEmail={() => router.replace('/sign-up')} />;
}
