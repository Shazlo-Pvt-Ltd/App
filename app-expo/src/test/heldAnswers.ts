import { ApolloLink } from '@apollo/client';
import { MockLink, type MockedResponse } from '@apollo/client/testing';
import { Observable, type Subscription } from 'rxjs';

export interface HeldAnswers {
  /** For MockedProvider's `link`, in place of its `mocks`. */
  link: ApolloLink;
  /** From now on, requests for this operation wait until it is released. */
  hold(operationName: string): void;
  /**
   * Stops holding the operation, or with no name every operation, and lets the requests that
   * waited for it go on to their mocks.
   */
  release(operationName?: string): void;
}

/**
 * Mocked answers that wait for the test. A MockLink answers 20 to 50 ms after the request, by the
 * clock, so on a busy machine a check meant to run before an answer (a loading state, or leaving
 * the screen while a request is out) can run after it. A request for a held operation reaches the
 * mocks only once the test releases it; every other request is answered as by MockedProvider.
 *
 * `held` names the operations held from the start; left out, every operation is.
 */
export function heldAnswers(mocks: readonly MockedResponse[], held?: readonly string[]): HeldAnswers {
  const mockLink = new MockLink(mocks);
  let holdingAll = held === undefined;
  const holding = new Set(held);
  const waiting: { name: string | undefined; go: () => void }[] = [];

  const link = new ApolloLink(
    (operation) =>
      new Observable<ApolloLink.Result>((observer) => {
        let inner: Subscription | undefined;
        let closed = false;
        const go = () => {
          if (!closed) inner = mockLink.request(operation).subscribe(observer);
        };
        const name = operation.operationName;
        if (holdingAll || (name !== undefined && holding.has(name))) waiting.push({ name, go });
        else go();
        return () => {
          closed = true;
          inner?.unsubscribe();
        };
      }),
  );

  return {
    link,
    hold: (operationName) => {
      holding.add(operationName);
    },
    release: (operationName) => {
      if (operationName === undefined) {
        holdingAll = false;
        holding.clear();
      } else {
        holding.delete(operationName);
      }
      const due = waiting.filter((request) => operationName === undefined || request.name === operationName);
      due.forEach((request) => waiting.splice(waiting.indexOf(request), 1));
      due.forEach((request) => request.go());
    },
  };
}

/** MockedProvider's props for plain mocks or held answers. */
export function answersFrom(source: readonly MockedResponse[] | HeldAnswers) {
  return 'link' in source ? { link: source.link } : { mocks: source };
}
