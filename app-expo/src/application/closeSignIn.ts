import { useNavigation, useRouter } from 'expo-router';

/**
 * Closes the sign-in flow once the person is signed in or signed up.
 *
 * Sign in, sign-up and verify-email sit in their own stack inside a modal. `router.dismissAll()`
 * only returns to the first screen of that inner stack, which left a signed-in customer on a Sign
 * in screen that refuses everything. Going back in the parent navigator closes the whole modal,
 * however many screens deep the person is.
 */
export function useCloseSignIn(): () => void {
  const navigation = useNavigation();
  const router = useRouter();
  return () => {
    const parent = navigation.getParent();
    if (parent?.canGoBack()) parent.goBack();
    // Opened straight from a link, with nothing underneath: open the app instead.
    else router.replace('/');
  };
}
