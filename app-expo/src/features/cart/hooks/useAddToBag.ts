import { useApolloClient } from '@apollo/client/react';
import { useCallback } from 'react';

import { addToBag } from '../api/addToBag';

/** Adds one of a size to the bag of the person signed in now. Rejects with an AppError. */
export function useAddToBag(): (variantId: string) => Promise<void> {
  const client = useApolloClient();
  return useCallback((variantId: string) => addToBag(client, variantId), [client]);
}
