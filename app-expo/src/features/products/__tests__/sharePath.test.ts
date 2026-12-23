import { productIdFromShareSlug } from '../domain/sharePath';

const ID = '0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e';

describe('productIdFromShareSlug', () => {
  it('reads the id after the last "--", whatever the name holds', () => {
    expect(productIdFromShareSlug(`block-print-kurta--${ID}`)).toBe(ID);
    expect(productIdFromShareSlug(`a--b--${ID}`)).toBe(ID);
    expect(productIdFromShareSlug(`--${ID}`)).toBe(ID);
  });

  it('takes a bare id, and any case', () => {
    expect(productIdFromShareSlug(ID.toUpperCase())).toBe(ID);
  });

  it('finds nothing in a link without a product id', () => {
    expect(productIdFromShareSlug('block-print-kurta')).toBeNull();
    expect(productIdFromShareSlug(`block-print-kurta--${ID}x`)).toBeNull();
    expect(productIdFromShareSlug('')).toBeNull();
  });
});
