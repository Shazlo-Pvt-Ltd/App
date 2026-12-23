/**
 * A product's share link ends in its id: `/p/block-print-kurta--<id>` (Core's
 * `product_share_path`). The id is read from after the last `--`, the name before it being only
 * for people reading the link. Null when the link holds no product id.
 */
const SEPARATOR = '--';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function productIdFromShareSlug(slug: string): string | null {
  const at = slug.lastIndexOf(SEPARATOR);
  const id = at === -1 ? slug : slug.slice(at + SEPARATOR.length);
  return UUID.test(id) ? id.toLowerCase() : null;
}
