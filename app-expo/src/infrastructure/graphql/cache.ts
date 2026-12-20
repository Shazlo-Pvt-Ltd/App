/**
 * Apollo cache policies (architecture section 8).
 * - `Cart` has no id in Core but there is exactly one per user (OneToOne in
 *   `shazlo/orders/models.py`) and every client belongs to one user, so it is a singleton.
 * - Cursor lists merge page by page; a request without a cursor is a refresh and replaces them.
 *   `likedProducts` items have no id of their own (a like, not an entity), so its pages are
 *   de-duplicated by each like's cursor.
 * - `ClosetMember.id` is the person's id, not the membership's, and one person has a different
 *   role in each closet: members are kept inside their closet, never merged across closets.
 */
import { InMemoryCache, type FieldPolicy, type Reference } from '@apollo/client';

/** Appends pages for cursor-paged list fields, de-duplicating entities by reference. */
export function cursorListPolicy(): FieldPolicy<readonly Reference[]> {
  return {
    keyArgs: false,
    merge(existing, incoming, { args }) {
      const isNextPage = typeof args?.cursor === 'string' && args.cursor !== '';
      if (!isNextPage || !existing) return incoming;
      const seen = new Set(existing.map((item) => item.__ref));
      return [...existing, ...incoming.filter((item) => !seen.has(item.__ref))];
    },
  };
}

/** Appends pages of `likedProducts`, de-duplicating likes by their cursor. */
export function likedListPolicy(): FieldPolicy<readonly object[]> {
  return {
    keyArgs: false,
    merge(existing, incoming, { args, readField }) {
      const isNextPage = typeof args?.cursor === 'string' && args.cursor !== '';
      if (!isNextPage || !existing) return incoming;
      const seen = new Set(existing.map((like) => readField<string>('cursor', like as Reference)));
      return [...existing, ...incoming.filter((like) => !seen.has(readField<string>('cursor', like as Reference)))];
    },
  };
}

export function createCache(): InMemoryCache {
  return new InMemoryCache({
    typePolicies: {
      Cart: { keyFields: [] },
      ClosetMember: { keyFields: false },
      Query: {
        fields: {
          orders: cursorListPolicy(),
          likedProducts: likedListPolicy(),
        },
      },
    },
  });
}
