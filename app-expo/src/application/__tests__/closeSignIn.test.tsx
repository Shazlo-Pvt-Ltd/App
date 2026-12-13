import { Stack, useRouter } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Pressable, Text } from 'react-native';

import { useCloseSignIn } from '../closeSignIn';

/** The real shape of the app: a root stack, the tabs, and the sign-in flow as a modal with its own stack. */
function Link({ label, to }: { label: string; to: '/sign-in' | '/sign-up' | '/verify-email' }) {
  const router = useRouter();
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(to)}>
      <Text>{label}</Text>
    </Pressable>
  );
}

function Done() {
  const close = useCloseSignIn();
  return (
    <Pressable accessibilityRole="button" onPress={close}>
      <Text>Done</Text>
    </Pressable>
  );
}

const routes = {
  _layout: () => (
    <Stack>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(auth)" options={{ presentation: 'modal' }} />
    </Stack>
  ),
  '(tabs)/_layout': () => <Stack />,
  '(tabs)/profile': () => (
    <>
      <Text>Profile</Text>
      <Link label="Sign in" to="/sign-in" />
    </>
  ),
  '(auth)/_layout': () => <Stack />,
  '(auth)/sign-in': () => (
    <>
      <Text>Sign in screen</Text>
      <Link label="Create an account" to="/sign-up" />
      <Done />
    </>
  ),
  '(auth)/sign-up': () => (
    <>
      <Text>Sign-up screen</Text>
      <Link label="Verify" to="/verify-email" />
      <Done />
    </>
  ),
  '(auth)/verify-email': () => (
    <>
      <Text>Verify screen</Text>
      <Done />
    </>
  ),
};

async function openSignIn() {
  await renderRouter(routes, { initialUrl: '/profile' });
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

describe('closing the sign-in flow', () => {
  it('goes back to Profile after signing in', async () => {
    await openSignIn();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen).toHavePathname('/profile');
  });

  it('goes back to Profile, not to Sign in, after signing up from Sign in', async () => {
    await openSignIn();
    await fireEvent.press(screen.getByRole('button', { name: 'Create an account' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen).toHavePathname('/profile');
  });

  it('goes back to Profile after verifying the email, two screens deep', async () => {
    await openSignIn();
    await fireEvent.press(screen.getByRole('button', { name: 'Create an account' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Verify' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen).toHavePathname('/profile');
  });

  it('opens the app when the flow was opened straight from a link', async () => {
    await renderRouter(routes, { initialUrl: '/sign-up' });
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen).not.toHavePathname('/sign-up');
    expect(screen).not.toHavePathname('/sign-in');
  });
});
