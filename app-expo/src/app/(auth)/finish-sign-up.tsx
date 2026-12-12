import { useRouter } from 'expo-router';

import { useCloseSignIn } from '../../application/closeSignIn';
import { FinishSignUpScreen } from '../../features/account';

export default function FinishSignUpRoute() {
  const router = useRouter();
  const close = useCloseSignIn();
  return <FinishSignUpScreen onDone={close} onStartAgain={() => router.replace('/sign-in')} />;
}
