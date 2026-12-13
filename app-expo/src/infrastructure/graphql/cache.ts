/**
 * Apollo cache policies (architecture section 8).
 * - `Cart` has no id in Core but there is exactly one per user (OneToOne in
 *   `shazlo/orders/models.py`) and every client belongs to one user, so it is a singleton.
 * - Cursor lists merge page by page; a request without a cursor is a refresh and replaces them.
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

export function createCache(): InMemoryCache {
  return new InMemoryCache({
    typePolicies: {
      Cart: { keyFields: [] },
      Query: {
        fields: {
          orders: cursorListPolicy(),
        },
      },
    },
  });
}
