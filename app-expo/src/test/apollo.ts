import type { MockedResponse } from '@apollo/client/testing';

/**
 * The same request, never answered (no timer either): the screen stays in the state it shows
 * while Core is asked, for as long as the test looks. An answer due "after 0 ms" can come before
 * the first look on a busy machine, which made loading checks fail now and then.
 */
export function stillAsking(mock: MockedResponse): MockedResponse {
  return { request: mock.request, delay: Infinity };
}
