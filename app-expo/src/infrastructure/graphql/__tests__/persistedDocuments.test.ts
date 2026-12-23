/**
 * The list of documents Core lets this app run in production (ADR 0011). Core runs the listed
 * text, not what the phone holds, so the two must say the same.
 */
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Kind, parse, print, type DocumentNode } from 'graphql';

import { createCache } from '../cache';
import * as generated from '../gql/graphql';

const listed = JSON.parse(readFileSync(join(__dirname, '..', 'gql', 'persisted-documents.json'), 'utf8')) as Record<
  string,
  string
>;

function isDocument(value: unknown): value is DocumentNode {
  return typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === Kind.DOCUMENT;
}

const operations = Object.values(generated as Record<string, unknown>)
  .filter(isDocument)
  .filter((document) => document.definitions.some((part) => part.kind === Kind.OPERATION_DEFINITION));

const idOf = (document: DocumentNode) => (document as { __meta__?: { hash?: string } }).__meta__?.hash;

function operationNames(document: DocumentNode): string[] {
  return document.definitions.flatMap((part) =>
    part.kind === Kind.OPERATION_DEFINITION ? [part.name?.value ?? '(unnamed)'] : [],
  );
}

describe('persisted documents', () => {
  it('lists exactly the operations the app has, each under the id its document carries', () => {
    expect(operations.length).toBeGreaterThan(0);
    expect(operations.map(idOf).sort()).toEqual(Object.keys(listed).sort());
    for (const document of operations) {
      const text = listed[idOf(document) ?? ''] ?? '';
      expect(operationNames(parse(text))).toEqual(operationNames(document));
    }
  });

  it("names each document by the sha256 of its text, as Core's loader requires", () => {
    for (const [id, text] of Object.entries(listed)) {
      expect(id).toBe(`sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`);
    }
  });

  it('already asks for every __typename the cache needs, so Apollo adds nothing Core would not run', () => {
    const cache = createCache();
    for (const document of operations) {
      expect(print(cache.transformDocument(document))).toBe(print(document));
    }
  });
});
