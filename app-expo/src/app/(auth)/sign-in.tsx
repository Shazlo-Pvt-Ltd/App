import { useRouter } from 'expo-router';

import { useCloseSignIn } from '../../application/closeSignIn';
import { SignInScreen } from '../../features/account';

export default function SignInRoute() {
  const router = useRouter();
  const close = useCloseSignIn();
  return (
    <SignInScreen
      onDone={close}
      onCreateAccount={() => router.push('/sign-up')}
      onFinishSignUp={() => router.push('/finish-sign-up')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
    />
  );
}
