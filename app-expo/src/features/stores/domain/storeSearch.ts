/**
 * The stores whose name holds `search`, ignoring case, in the order given. Pure. The caller trims
 * `search`, and "" finds every store. The same meaning as Core's own search (stores_list in
 * shazlo/catalog/selectors.py), except that Core also reads ß as ss.
 */
export function storesMatching<Store extends { name: string }>(stores: readonly Store[], search: string): Store[] {
  const wanted = search.toLowerCase();
  return stores.filter((store) => store.name.toLowerCase().includes(wanted));
}
