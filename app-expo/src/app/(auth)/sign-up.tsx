import { useRouter } from 'expo-router';

import { SignUpScreen } from '../../features/account';

export default function SignUpRoute() {
  const router = useRouter();
  return (
    <SignUpScreen
      onVerifyEmail={() => router.push('/verify-email')}
      onDone={() => (router.canDismiss() ? router.dismissAll() : router.replace('/'))}
      onSignIn={() => router.replace('/sign-in')}
    />
  );
}
