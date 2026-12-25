import { useRouter } from 'expo-router';

import { useCloseSignIn } from '../../application/closeSignIn';
import { SignUpScreen } from '../../features/account';
import { useRetrySession } from '../../session/SessionProvider';

export default function SignUpRoute() {
  const router = useRouter();
  const close = useCloseSignIn();
  const retrySession = useRetrySession();
  return (
    <SignUpScreen
      onVerifyEmail={() => router.push('/verify-email')}
      onDone={close}
      onSignIn={() => router.replace('/sign-in')}
      onFinishSignUp={() => router.push('/finish-sign-up')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/sign-in'))}
      onRetrySession={retrySession}
    />
  );
}
