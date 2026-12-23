import { ApolloClient, InMemoryCache } from '@apollo/client';
import { MockLink, type MockedResponse } from '@apollo/client/testing';

import { ConsentVersionsDocument } from '../../infrastructure/graphql/gql/graphql';
import type * as Consent from '../consent';

const PUBLISHED = { termsVersion: '2026-11-21', privacyVersion: '2026-11-21' };
const NEWER = { termsVersion: '2027-02-01', privacyVersion: '2026-11-21' };

const answer = (versions: typeof PUBLISHED): MockedResponse => ({
  request: { query: ConsentVersionsDocument },
  result: { data: { publicConfig: { __typename: 'PublicConfig', ...versions } } },
});
const offline: MockedResponse = {
  request: { query: ConsentVersionsDocument },
  error: new Error('Network request failed'),
};

function clientAnswering(...responses: MockedResponse[]) {
  return new ApolloClient({ cache: new InMemoryCache(), link: new MockLink(responses) });
}

/** A fresh module each time: what it remembers lasts for the app run, so for one test here. */
function loadConsent(): typeof Consent {
  let loaded: typeof Consent | undefined;
  jest.isolateModules(() => {
    loaded = jest.requireActual<typeof Consent>('../consent');
  });
  if (!loaded) throw new Error('consent did not load');
  return loaded;
}

describe('fetchConsentVersions', () => {
  it('reads the versions Core publishes in publicConfig', async () => {
    const { fetchConsentVersions } = loadConsent();
    await expect(fetchConsentVersions(clientAnswering(answer(PUBLISHED)))).resolves.toEqual(PUBLISHED);
  });

  it("asks Core every time, not Apollo's cache, so a change of terms is seen at once", async () => {
    const { fetchConsentVersions } = loadConsent();
    const client = clientAnswering(answer(PUBLISHED), answer(NEWER));
    await expect(fetchConsentVersions(client)).resolves.toEqual(PUBLISHED);
    await expect(fetchConsentVersions(client)).resolves.toEqual(NEWER);
  });

  it('uses the versions read earlier in this app run when Core cannot be reached', async () => {
    const { fetchConsentVersions } = loadConsent();
    await fetchConsentVersions(clientAnswering(answer(PUBLISHED)));
    await expect(fetchConsentVersions(clientAnswering(offline))).resolves.toEqual(PUBLISHED);
  });

  it('passes the failure on when it has never read them', async () => {
    const { fetchConsentVersions } = loadConsent();
    await expect(fetchConsentVersions(clientAnswering(offline))).rejects.toThrow('Network request failed');
  });
});
