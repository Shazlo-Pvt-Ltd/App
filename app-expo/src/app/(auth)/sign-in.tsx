import { useRouter } from 'expo-router';

import { SignInScreen } from '../../features/account';

export default function SignInRoute() {
  const router = useRouter();
  return (
    <SignInScreen
      onDone={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      onCreateAccount={() => router.push('/sign-up')}
    />
  );
}
