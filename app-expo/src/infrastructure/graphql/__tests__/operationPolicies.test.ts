import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { MUTATION_POLICIES, OUTBOX_MUTATIONS, policyFor } from '../operationPolicies';

const SRC = join(__dirname, '..', '..', '..');
const SKIP_DIRS = new Set(['gql', '__tests__', 'node_modules']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Names of every `mutation Name` written in a GraphQL document under src/. */
function mutationNamesInSource(): string[] {
  const names = new Set<string>();
  for (const file of sourceFiles(SRC)) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\bmutation\s+([A-Z][A-Za-z0-9_]*)/g)) {
      if (match[1]) names.add(match[1]);
    }
  }
  return [...names];
}

describe('operation policy registry', () => {
  it('has an entry for every mutation document in the app', () => {
    const registered = new Set([...Object.keys(MUTATION_POLICIES), ...Object.keys(OUTBOX_MUTATIONS)]);
    const missing = mutationNamesInSource().filter((name) => !registered.has(name));
    expect(missing).toEqual([]);
  });

  it('never retries an unregistered mutation', () => {
    expect(policyFor('SomethingNew', 'mutation')).toEqual({ unknownOutcomeRetry: false, maxAttempts: 1 });
  });

  it('retries queries up to four attempts', () => {
    expect(policyFor('Feed', 'query')).toEqual({ unknownOutcomeRetry: true, maxAttempts: 4 });
  });

  it('never retries account deletion', () => {
    expect(policyFor('AccountDelete', 'mutation').maxAttempts).toBe(1);
  });

  it('never resends cancelling an order: a resend would be refused and mislead', () => {
    expect(policyFor('OrderCancel', 'mutation')).toEqual({ unknownOutcomeRetry: false, maxAttempts: 1 });
  });

  it("resends adding a closet's pieces to the bag only after a refusal that ran nothing", () => {
    expect(policyFor('ClosetAddToCart', 'mutation').unknownOutcomeRetry).toBe(false);
  });

  it('never resends making an invite link, which would make another', () => {
    expect(policyFor('ClosetInvite', 'mutation')).toEqual({ unknownOutcomeRetry: false, maxAttempts: 1 });
  });

  it('never resends making a closet, which could make two', () => {
    expect(policyFor('ClosetCreate', 'mutation')).toEqual({ unknownOutcomeRetry: false, maxAttempts: 1 });
  });

  it('never retries saving a new address, which could save it twice', () => {
    expect(policyFor('AddressCreate', 'mutation')).toEqual({ unknownOutcomeRetry: false, maxAttempts: 1 });
  });
});
