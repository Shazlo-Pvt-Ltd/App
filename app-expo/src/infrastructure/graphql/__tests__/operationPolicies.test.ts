import { readdirSync, readFileSync, statSync } from 'fs';
import { Kind, parse } from 'graphql';
import { join } from 'path';

import { MUTATION_POLICIES, OUTBOX_MUTATIONS, policyFor, type OperationType } from '../operationPolicies';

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

/**
 * Every named operation in a `graphql(`...`)` document under src/, parsed as the link will see it:
 * name to the kinds it is written as (one, unless two documents share a name).
 */
function operationsInSource(): Map<string, string[]> {
  const operations = new Map<string, string[]>();
  for (const file of sourceFiles(SRC)) {
    for (const [, body] of readFileSync(file, 'utf8').matchAll(/\bgraphql\(\s*`([^`]*)`/g)) {
      for (const definition of parse(body ?? '').definitions) {
        if (definition.kind !== Kind.OPERATION_DEFINITION || !definition.name) continue;
        const name = definition.name.value;
        operations.set(name, [...(operations.get(name) ?? []), definition.operation]);
      }
    }
  }
  return operations;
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

  it('never resends a return request: a resend would be refused invalid_transition and mislead', () => {
    expect(policyFor('ReturnRequest', 'mutation')).toEqual({ unknownOutcomeRetry: false, maxAttempts: 1 });
  });

  it.each(['ClosetRename', 'ClosetDelete'])('resends %s after an unknown outcome: a repeat changes nothing', (name) => {
    expect(policyFor(name, 'mutation')).toEqual({ unknownOutcomeRetry: true, maxAttempts: 3 });
  });

  it('registers the Phase B mutations by name, so none falls back to the unregistered default', () => {
    expect(Object.keys(MUTATION_POLICIES)).toEqual(
      expect.arrayContaining(['AccountDelete', 'ReturnRequest', 'ClosetRename', 'ClosetDelete']),
    );
  });

  // Reads that are safe to resend, AccountProbe above all: it is how a lost accountDelete answer is
  // settled, so it must stay a query the link retries, never a mutation sent once.
  it.each(['FeedFilterOptions', 'FilterBrands', 'Stores', 'AccountProbe'])(
    'sends the Phase B read %s as a query document, retried as one, with no mutation policy of its own',
    (name) => {
      const kinds = operationsInSource().get(name) ?? [];
      expect(kinds).toEqual(['query']);
      // The policy the link picks for the document as written.
      expect(policyFor(name, kinds[0] as OperationType)).toEqual({ unknownOutcomeRetry: true, maxAttempts: 4 });
      expect(Object.keys(MUTATION_POLICIES)).not.toContain(name);
      expect(Object.keys(OUTBOX_MUTATIONS)).not.toContain(name);
    },
  );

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
