/** Adapts Apollo Client 4's error classes to the app's AppError (see errors.ts). */
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';

import { AppError, decodeGraphQLErrors, decodeServerResponse, networkError } from './errors';

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (CombinedGraphQLErrors.is(error)) return decodeGraphQLErrors(error.errors);
  if (ServerError.is(error)) return decodeServerResponse(error.statusCode, error.bodyText);
  return networkError(error);
}
